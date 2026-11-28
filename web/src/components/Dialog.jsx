import { useEffect, useId, useRef } from 'react';
import { CloseIcon } from '../dsbot-ui/icons.jsx';

export function Dialog({ title, children, onClose, busy = false, initialFocus, className }) {
  const titleId = useId();
  const element = useRef(null);
  useEffect(() => {
    const before = document.activeElement;
    const focus = initialFocus?.current || element.current.querySelector('input,button,textarea,[tabindex="0"]');
    focus?.focus();
    return () => { if (before?.isConnected) before.focus(); };
  }, []);
  const keyDown = event => {
    if (event.key === 'Escape' && onClose && !busy) { event.stopPropagation(); onClose(); }
    if (event.key !== 'Tab') return;
    const controls = [...element.current.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),[tabindex="0"]')];
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };
  return <div className="qb-overlay"><section ref={element} role="dialog" aria-modal="true" aria-labelledby={titleId} className={className ? `qb-dialog ${className}` : 'qb-dialog'} onKeyDown={keyDown}>
    <header className="bt-create-head"><h2 id={titleId} className="bt-create-title">{title}</h2>{onClose && <button type="button" className="bt-round" aria-label="关闭对话框" disabled={busy} onClick={onClose}><CloseIcon /></button>}</header>
    <div className="qb-dialog-body">{children}</div>
  </section></div>;
}
