"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";
import { trackError } from "@/lib/logger";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
}

/**
 * Catches render failures, reports them through the shared logger / error sink,
 * and shows a short recovery message instead of a blank screen.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    trackError("react-error-boundary", error, { componentStack: info.componentStack ?? "" });
  }

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <div className="screen" role="alert" style={{ padding: 24 }}>
            <h1>Something went wrong</h1>
            <p>The screen hit an unexpected error. Close it and try again.</p>
            <button className="btn btn-primary" type="button" onClick={() => this.setState({ hasError: false })}>
              Try again
            </button>
          </div>
        )
      );
    }
    return this.props.children;
  }
}
