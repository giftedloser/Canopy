import { Component, type ReactNode } from "react";
import { ErrorState } from "@/components/shared/states";

/** Keeps one broken page from taking down the window. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <ErrorState
        className="m-10"
        title="This page stopped working"
        error={this.state.error}
        onRetry={() => this.setState({ error: null })}
      />
    );
  }
}
