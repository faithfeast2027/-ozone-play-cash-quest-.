import { Component, type ReactNode } from 'react';

/** Keeps a buddy crash from taking down the AR view: logs it and remounts the buddies after a moment. */
export default class BuddyBoundary extends Component<{ children: ReactNode }, { err: boolean; key: number }> {
  state = { err: false, key: 0 };
  private tries = 0;
  static getDerivedStateFromError() { return { err: true }; }
  componentDidCatch(e: unknown) {
    console.error('[buddies] crashed, restarting', e);
    if (this.tries++ < 3) window.setTimeout(() => this.setState((s) => ({ err: false, key: s.key + 1 })), 800);
  }
  render() { return this.state.err ? null : <div key={this.state.key} style={{ display: 'contents' }}>{this.props.children}</div>; }
}
