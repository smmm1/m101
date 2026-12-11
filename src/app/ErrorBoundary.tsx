import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './ui';

interface State {
  error: Error | null;
}

/** Catches render errors so a bad record shows a message instead of an empty page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('M101 render error', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid h-full place-items-center p-6">
        <div className="max-w-md rounded-xl border border-line bg-surface p-6 text-center">
          <h1 className="text-lg font-semibold">แสดงหน้านี้ไม่ได้</h1>
          <p className="mt-2 text-sm text-ink-muted">ข้อมูลบางรายการอาจไม่สมบูรณ์ กดลองใหม่ หรือรีเฟรชหน้า</p>
          <p className="mt-2 break-words font-mono text-xs text-ink-muted">{this.state.error.message}</p>
          <div className="mt-5 flex justify-center gap-2">
            <Button onClick={() => this.setState({ error: null })}>ลองใหม่</Button>
            <Button variant="primary" onClick={() => window.location.reload()}>
              รีเฟรช
            </Button>
          </div>
        </div>
      </div>
    );
  }
}
