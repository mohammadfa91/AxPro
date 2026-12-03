import { Component, type ErrorInfo, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

class RootErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("AxPro root render error:", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="h-screen w-screen bg-neutral-950 text-red-300 p-6 font-mono text-xs overflow-auto">
          <div className="text-sm font-semibold text-red-200 mb-2">
            AxPro failed to render
          </div>
          <pre className="whitespace-pre-wrap break-words text-neutral-300">
            {this.state.error.stack || this.state.error.message}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>,
);
