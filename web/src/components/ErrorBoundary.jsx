import { Component } from 'react';

export class ErrorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="qb-boot" role="alert">
      <p>界面出现异常，请刷新页面重试。</p>
      <button type="button" className="qb-primary" onClick={() => window.location.reload()}>刷新页面</button>
    </div>;
  }
}