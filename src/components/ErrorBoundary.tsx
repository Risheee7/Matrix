import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected runtime error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#030804] text-emerald-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-xl border border-red-500/40 bg-[#071309] p-6 space-y-4">
            <h1 className="text-lg font-bold text-red-400">Glitch in the Matrix</h1>
            <p className="text-xs font-mono text-emerald-200/80 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] rounded-lg bg-[#00FF41] px-4 py-2 text-xs font-bold text-[#030804]"
            >
              Reboot Interface
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
