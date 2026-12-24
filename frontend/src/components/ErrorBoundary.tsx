import { Component, type ReactNode } from 'react';
import { Court } from './Court';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Court>
        <main className="page">
          <div className="notice" role="alert">
            <p>This page stopped working. Reload it to carry on.</p>
            <button type="button" className="button" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </main>
      </Court>
    );
  }
}
