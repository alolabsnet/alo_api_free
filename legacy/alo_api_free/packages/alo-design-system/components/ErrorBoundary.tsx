import React from 'react';
import { ErrorState } from './States';

interface Props {
  region: string;
  children: React.ReactNode;
}

interface State {
  error: Error | null;
}

// Isolates a failing view so one broken panel does not blank the whole app.
// The technical detail goes to the console only; the user sees a plain message and a retry.
export class ErrorBoundary extends React.Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[${this.props.region}] render error`, error, info.componentStack);
  }

  override render() {
    if (this.state.error) {
      return (
        <ErrorState
          title={`The ${this.props.region} view could not be displayed`}
          message="Retry, or refresh the page. The error was logged in the browser console."
          onRetry={() => this.setState({ error: null })}
        />
      );
    }
    return this.props.children;
  }
}
