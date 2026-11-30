# Contributing to AxPro

Contributions, bug reports, plugin ideas, and cross-platform packaging improvements are welcome!

## Reporting Bugs
Please open an issue including:
1. Your OS / Windows version and GPU (if using ONNX AI features).
2. Exact steps to reproduce (single vs. multi-pane, Viewer vs. Edit Mode).
3. Any console/dev logs if available.

## Development Workflow
1. Fork the repository and create a feature branch (`git checkout -b feat/my-feature`).
2. Keep frontend UI and Canvas2D editor code modular and lightweight without introducing heavy external bundle dependencies.
3. Verify the frontend builds cleanly before opening a PR:
   ```bash
   npm --prefix frontend run build
   ```
4. If adding Python engine or plugin features, keep optional AI dependencies lazy-loaded and add tests under `engine/tests/`.

## Adding Built-In Plugins
Place experimental plugins inside `engine/plugins/` using the `@axpro_tool` decorator and `ToolParam` descriptors so the UI automatically exposes typed controls.
