import { X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';

export function Modal({ title, eyebrow, icon, children, onClose, className = '' }: {
  title: string;
  eyebrow?: string;
  icon?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  return (
    <dialog
      ref={ref}
      className={`modal ${className}`}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="modal-topline">
        {icon && <span className="modal-icon">{icon}</span>}
        <button className="icon-button modal-close" aria-label="关闭窗口" onClick={onClose}><X size={20} /></button>
      </div>
      {eyebrow && <p className="modal-eyebrow">{eyebrow}</p>}
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
