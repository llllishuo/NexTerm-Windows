import { h, Fragment } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from './icons';
import { getState, setState, closeModal } from './state';

export function Btn({ icon, children, kind = '', title, onClick, disabled, small, active, type = 'button', class: cls = '' }) {
  return (
    <button type={type} class={`btn ${kind} ${small ? 'sm' : ''} ${active ? 'active' : ''} ${!children ? 'icon-only' : ''} ${cls}`}
      title={title} onClick={onClick} disabled={disabled}>
      {icon && <Icon name={icon} size={small ? 14 : 16} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Field({ label, hint, children, wide, inline }) {
  return (
    <label class={`field ${wide ? 'wide' : ''} ${inline ? 'inline' : ''}`}>
      {label && <span class="field-label">{label}</span>}
      {children}
      {hint && <span class="field-hint">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, title }) {
  return (
    <label class="toggle" title={title}>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.currentTarget.checked)} />
      <span class="track"><span class="thumb" /></span>
      {label && <span class="toggle-label">{label}</span>}
    </label>
  );
}

export function Select({ value, onChange, options, class: cls = '' }) {
  return (
    <select class={'input ' + cls} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
      {options.map((o) => (Array.isArray(o) ? <option value={o[0]}>{o[1]}</option> : <option value={o}>{o}</option>))}
    </select>
  );
}

export function Seg({ value, onChange, options }) {
  return (
    <div class="seg">
      {options.map(([v, l, ic]) => (
        <button type="button" class={value === v ? 'on' : ''} onClick={() => onChange(v)}>
          {ic && <Icon name={ic} size={14} />}{l}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, icon, onClose, children, footer, width = 560, class: cls = '' }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose && onClose(); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [onClose]);
  return (
    <div class="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose && onClose(); }}>
      <div class={'modal ' + cls} style={{ width }} role="dialog">
        <div class="modal-head">
          {icon && <Icon name={icon} size={18} />}
          <h3>{title}</h3>
          <span class="grow" />
          {onClose && <Btn icon="x" kind="ghost" small onClick={onClose} title="关闭 (Esc)" />}
        </div>
        <div class="modal-body">{children}</div>
        {footer && <div class="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

// ---------------- context menu ----------------
let menuSetter = null;
export function showMenu(e, items) {
  e.preventDefault(); e.stopPropagation();
  menuSetter && menuSetter({ x: e.clientX, y: e.clientY, items });
}
export function MenuHost() {
  const [m, setM] = useState(null);
  const ref = useRef();
  menuSetter = setM;
  useEffect(() => {
    if (!m) return;
    const close = () => setM(null);
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    const el = ref.current;
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.right > innerWidth) el.style.left = Math.max(4, innerWidth - r.width - 4) + 'px';
      if (r.bottom > innerHeight) el.style.top = Math.max(4, innerHeight - r.height - 4) + 'px';
    }
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('blur', close); window.removeEventListener('resize', close); };
  }, [m]);
  if (!m) return null;
  return (
    <div class="ctxmenu" ref={ref} style={{ left: m.x, top: m.y }} onMouseDown={(e) => e.stopPropagation()}>
      {m.items.filter(Boolean).map((it) => (it === '-' ? <div class="sep" /> : (
        <button class={`mi ${it.danger ? 'danger' : ''}`} disabled={it.disabled} onClick={() => { setM(null); it.action && it.action(); }}>
          <span class="mi-ico">{it.icon && <Icon name={it.icon} size={14} />}{it.checked && <Icon name="check" size={14} />}</span>
          <span class="mi-label">{it.label}</span>
          {it.kbd && <span class="kbd">{it.kbd}</span>}
        </button>
      )))}
    </div>
  );
}

// ---------------- toasts ----------------
export function Toasts({ toasts }) {
  return (
    <div class="toasts">
      {toasts.map((t) => <div key={t.id} class={'toast ' + t.level}>{t.msg}</div>)}
    </div>
  );
}

// ---------------- generic prompt modal (state.ask) ----------------
export function AskModal({ m }) {
  const [val, setVal] = useState(m.value || '');
  const [save, setSave] = useState(false);
  const inputRef = useRef();
  useEffect(() => { setTimeout(() => inputRef.current && inputRef.current.focus(), 30); }, []);
  const ok = () => {
    if (m.type === 'confirm' || m.type === 'message') return closeModal(true);
    closeModal(m.raw ? { value: val, save } : val);
  };
  const cancel = () => closeModal(m.type === 'confirm' ? false : null);
  return (
    <Modal title={m.title || '提示'} icon={m.type === 'confirm' ? 'info' : 'edit'} onClose={cancel} width={m.width || 460}
      footer={<>
        {m.type !== 'message' && <Btn onClick={cancel}>取消</Btn>}
        <Btn kind={m.danger ? 'danger' : 'primary'} onClick={ok}>{m.okText || '确定'}</Btn>
      </>}>
      {m.message && <p class="ask-msg">{m.message}</p>}
      {m.detail && <pre class="ask-detail">{m.detail}</pre>}
      {(m.type === 'text' || m.type === 'password') && (
        <form onSubmit={(e) => { e.preventDefault(); ok(); }}>
          <input ref={inputRef} class="input" type={m.type === 'password' || m.secret ? 'password' : 'text'} value={val}
            placeholder={m.placeholder || ''} onInput={(e) => setVal(e.currentTarget.value)} />
          {m.allowSave && <div style={{ marginTop: 10 }}><Toggle checked={save} onChange={setSave} label="保存密码（系统加密存储）" /></div>}
        </form>
      )}
    </Modal>
  );
}
