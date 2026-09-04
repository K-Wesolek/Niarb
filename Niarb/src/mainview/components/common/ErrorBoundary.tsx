import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw, ClipboardCopy } from 'lucide-react';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

/**
 * Catches React rendering errors and displays a recovery UI instead of
 * white-screening the entire application.
 *
 * Wraps each page in the viewer tree so that a crash in one component
 * (e.g., NiiVue WebGL context loss) doesn't take down the sidebar or
 * other pages.
 */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.setState({ error, errorInfo });
    console.error('ErrorBoundary caught:', error, errorInfo.componentStack);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  handleCopyError = () => {
    const { error, errorInfo } = this.state;
    const text = `Error: ${error?.message}\nStack: ${error?.stack}\nComponent: ${errorInfo?.componentStack}`;
    navigator.clipboard.writeText(text).catch(() => {});
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="flex items-center justify-center min-h-[300px] bg-viewer-bg rounded-lg p-8">
          <div className="text-center max-w-md">
            <AlertTriangle size={48} className="mx-auto text-signal-warn mb-4" />
            <h3 className="text-lg font-semibold text-white mb-2">Something went wrong</h3>
            <p className="text-sm text-viewer-text-muted mb-4">
              {this.state.error?.message || 'An unexpected error occurred.'}
            </p>
            <div className="flex gap-3 justify-center">
              <button
                onClick={this.handleReset}
                className="flex items-center gap-2 px-4 py-2 bg-accent text-white rounded-lg hover:bg-accent text-sm"
              >
                <RotateCcw size={14} />
                Try Again
              </button>
              <button
                onClick={this.handleCopyError}
                className="flex items-center gap-2 px-4 py-2 bg-viewer-panel-2 text-viewer-text rounded-lg hover:bg-viewer-line text-sm"
              >
                <ClipboardCopy size={14} />
                Copy Error
              </button>
            </div>
            {process.env.NODE_ENV === 'development' && this.state.error && (
              <pre className="mt-4 p-3 bg-viewer-panel text-xs text-signal-neg rounded text-left overflow-auto max-h-40">
                {this.state.error.stack}
              </pre>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
