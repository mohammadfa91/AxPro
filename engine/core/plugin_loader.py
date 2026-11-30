from __future__ import annotations

from dataclasses import asdict, dataclass, field
import importlib.util
from pathlib import Path
import sys
import threading
import traceback
from typing import Any, Callable

from PIL import Image
from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer


@dataclass(frozen=True)
class ToolParam:
    name: str
    label: str
    type: str  # "float" | "int" | "bool" | "select" | "color" | "str"
    default: Any
    min: float | None = None
    max: float | None = None
    step: float | None = None
    options: tuple[str, ...] = ()
    description: str = ""


@dataclass
class OverlayBox:
    id: str
    label: str
    x0: int
    y0: int
    x1: int
    y1: int
    color: str = "#38bdf8"


@dataclass
class ToolContext:
    image: Image.Image
    source_path: Path | None
    params: dict[str, Any]
    preview: bool = False


@dataclass
class ToolResult:
    summary: str
    image: Image.Image | None = None
    overlays: list[OverlayBox] = field(default_factory=list)
    output_paths: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass
class RegisteredTool:
    id: str
    name: str
    category: str
    description: str
    params: list[ToolParam]
    fn: Callable[[ToolContext], ToolResult]
    supports_preview: bool = False
    modifies_canvas: bool = True
    is_plugin: bool = False
    source_file: str | None = None

    def to_schema(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "category": self.category,
            "description": self.description,
            "supports_preview": self.supports_preview,
            "modifies_canvas": self.modifies_canvas,
            "is_plugin": self.is_plugin,
            "source_file": self.source_file,
            "params": [asdict(p) for p in self.params],
        }


def axpro_tool(
    *,
    id: str,
    name: str,
    category: str = "Plugins",
    description: str = "",
    params: list[ToolParam] | None = None,
    supports_preview: bool = False,
    modifies_canvas: bool = True,
) -> Callable[[Callable[[ToolContext], ToolResult]], Callable[[ToolContext], ToolResult]]:
    """Decorator marking a Python function as an AxPro Studio tool or plugin."""

    def decorator(func: Callable[[ToolContext], ToolResult]) -> Callable[[ToolContext], ToolResult]:
        setattr(
            func,
            "__axpro_tool_meta__",
            {
                "id": id,
                "name": name,
                "category": category,
                "description": description or (func.__doc__ or "").strip(),
                "params": params or [],
                "supports_preview": supports_preview,
                "modifies_canvas": modifies_canvas,
            },
        )
        return func

    return decorator


class ToolRegistry:
    def __init__(self, plugins_dir: Path) -> None:
        self.plugins_dir = plugins_dir
        self._lock = threading.RLock()
        self._builtins: dict[str, RegisteredTool] = {}
        self._plugins: dict[str, RegisteredTool] = {}
        self._plugin_errors: dict[str, str] = {}
        self._revision: int = 1
        self._observer: Observer | None = None
        self._listeners: list[Callable[[int], None]] = []

    @property
    def revision(self) -> int:
        with self._lock:
            return self._revision

    def add_listener(self, cb: Callable[[int], None]) -> None:
        with self._lock:
            self._listeners.append(cb)

    def remove_listener(self, cb: Callable[[int], None]) -> None:
        with self._lock:
            if cb in self._listeners:
                self._listeners.remove(cb)

    def _notify_listeners(self, rev: int) -> None:
        with self._lock:
            cbs = list(self._listeners)
        for cb in cbs:
            try:
                cb(rev)
            except Exception:
                pass

    def register_builtin(self, func: Callable[[ToolContext], ToolResult]) -> None:
        meta = getattr(func, "__axpro_tool_meta__", None)
        if not meta:
            raise ValueError(f"Function {func.__name__} is missing @axpro_tool metadata")
        tool = RegisteredTool(
            id=meta["id"],
            name=meta["name"],
            category=meta["category"],
            description=meta["description"],
            params=list(meta["params"]),
            fn=func,
            supports_preview=meta["supports_preview"],
            modifies_canvas=meta["modifies_canvas"],
            is_plugin=False,
            source_file=None,
        )
        with self._lock:
            self._builtins[tool.id] = tool
            self._revision += 1

    def reload_plugins(self) -> int:
        self.plugins_dir.mkdir(parents=True, exist_ok=True)
        new_plugins: dict[str, RegisteredTool] = {}
        new_errors: dict[str, str] = {}

        for py_file in sorted(self.plugins_dir.glob("*.py")):
            if py_file.name.startswith("_"):
                continue
            mod_name = f"axpro_user_plugin_{py_file.stem}"
            try:
                if mod_name in sys.modules:
                    del sys.modules[mod_name]
                spec = importlib.util.spec_from_file_location(mod_name, py_file)
                if spec is None or spec.loader is None:
                    raise ImportError(f"Could not create module spec for {py_file}")
                module = importlib.util.module_from_spec(spec)
                sys.modules[mod_name] = module
                spec.loader.exec_module(module)

                for attr_name in dir(module):
                    obj = getattr(module, attr_name)
                    meta = getattr(obj, "__axpro_tool_meta__", None)
                    if callable(obj) and meta:
                        tool = RegisteredTool(
                            id=meta["id"],
                            name=meta["name"],
                            category=meta["category"],
                            description=meta["description"],
                            params=list(meta["params"]),
                            fn=obj,
                            supports_preview=meta["supports_preview"],
                            modifies_canvas=meta["modifies_canvas"],
                            is_plugin=True,
                            source_file=py_file.name,
                        )
                        new_plugins[tool.id] = tool
            except Exception:
                new_errors[py_file.name] = traceback.format_exc()

        with self._lock:
            self._plugins = new_plugins
            self._plugin_errors = new_errors
            self._revision += 1
            rev = self._revision

        self._notify_listeners(rev)
        return rev

    def list_tools(self) -> dict[str, Any]:
        with self._lock:
            tools = [t.to_schema() for t in self._builtins.values()] + [
                t.to_schema() for t in self._plugins.values()
            ]
            return {
                "revision": self._revision,
                "plugins_dir": str(self.plugins_dir),
                "tools": tools,
                "plugin_errors": dict(self._plugin_errors),
            }

    def get(self, tool_id: str) -> RegisteredTool | None:
        with self._lock:
            return self._builtins.get(tool_id) or self._plugins.get(tool_id)

    def start_watcher(self) -> None:
        self.plugins_dir.mkdir(parents=True, exist_ok=True)
        if self._observer is not None:
            return

        registry = self

        class _PluginHandler(FileSystemEventHandler):
            def on_any_event(self, event) -> None:  # type: ignore[override]
                src = getattr(event, "src_path", "")
                if str(src).endswith(".py"):
                    registry.reload_plugins()

        observer = Observer()
        observer.schedule(_PluginHandler(), str(self.plugins_dir), recursive=False)
        observer.daemon = True
        observer.start()
        self._observer = observer

    def stop_watcher(self) -> None:
        if self._observer is not None:
            self._observer.stop()
            self._observer.join(timeout=2)
            self._observer = None
