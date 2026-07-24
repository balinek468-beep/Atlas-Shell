import { Component, type ErrorInfo, type ReactNode } from "react";
import { GlassButton } from "../glass/GlassButton";
import { GlassSurface } from "../glass/GlassSurface";

type PanelErrorBoundaryProps = {
  name: string;
  children: ReactNode;
  onRetry?: () => void;
};

type PanelErrorBoundaryState = { error: Error | null };

export class PanelErrorBoundary extends Component<PanelErrorBoundaryProps, PanelErrorBoundaryState> {
  state: PanelErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): PanelErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[ATLAS Shell ${this.props.name}]`, error, info.componentStack);
    void window.atlasShell.reportRendererError(this.props.name, error.message, `${error.stack ?? ""}\n${info.componentStack ?? ""}`);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <GlassSurface level={3} className="panel-error" role="alert" ariaLabel={`${this.props.name} error`}>
        <p className="eyebrow">Panel recovery</p>
        <h2>{this.props.name} could not be displayed.</h2>
        <p>{this.state.error.message}</p>
        <div className="button-row">
          <GlassButton onClick={() => { this.setState({ error: null }); this.props.onRetry?.(); }}>Retry</GlassButton>
          <GlassButton tone="quiet" onClick={() => void window.atlasShell.shellAction("openDiagnostics")}>Open Diagnostics</GlassButton>
        </div>
      </GlassSurface>
    );
  }
}
