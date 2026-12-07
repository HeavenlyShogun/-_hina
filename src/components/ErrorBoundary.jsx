import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: String(error?.message || '發生未預期的介面錯誤'),
    };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Application ErrorBoundary caught an error:', error, errorInfo);
  }

  handleReset = () => {
    this.setState({
      hasError: false,
      errorMessage: '',
    });
  };

  handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="flex min-h-screen w-full items-center justify-center bg-[#020617] px-6 py-12 text-slate-100"
      >
        <div className="w-full max-w-lg rounded-[28px] border border-amber-300/20 bg-slate-950/90 p-7 shadow-2xl">
          <div className="flex items-center gap-3 text-amber-300">
            <AlertTriangle size={22} />
            <span className="text-xs font-black uppercase tracking-[0.26em]">
              Workspace Recovery
            </span>
          </div>
          <h1 className="mt-3 text-xl font-bold text-slate-50">
            畫面暫時發生異常，已攔截錯誤以避免遺失操作
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-300/80">
            這通常發生在匯入異常格式的 MIDI／MusicXML 檔案或瀏覽器音訊資源中斷時。你可以先嘗試恢復工作區，或重新載入頁面。
          </p>
          {this.state.errorMessage ? (
            <div className="mt-4 rounded-2xl border border-white/10 bg-black/40 px-4 py-3 font-mono text-xs text-rose-200/85 break-words">
              {this.state.errorMessage}
            </div>
          ) : null}
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 rounded-2xl border border-sky-300/30 bg-sky-500/15 px-4 py-2.5 text-xs font-bold tracking-[0.16em] text-sky-100 transition hover:bg-sky-500/25"
            >
              <RotateCcw size={14} />
              嘗試恢復工作區
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="inline-flex items-center gap-2 rounded-2xl border border-amber-300/30 bg-amber-500/15 px-4 py-2.5 text-xs font-bold tracking-[0.16em] text-amber-100 transition hover:bg-amber-500/25"
            >
              <RefreshCw size={14} />
              重新載入頁面
            </button>
          </div>
        </div>
      </div>
    );
  }
}
