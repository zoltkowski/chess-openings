import { useEffectEvent, useLayoutEffect, type ReactNode } from 'react';
import { registerMenu } from './menuHistory';

type Props = {
  children?: ReactNode;
  className?: string;
  onClose?: () => void;
  onBackdropClick?: () => void;
};

export function ModalBackdrop({ children, className = 'modal-backdrop', onClose, onBackdropClick }: Props) {
  const dismiss = useEffectEvent(() => {
    if (!onClose) return false;
    onClose();
    return true;
  });
  useLayoutEffect(() => registerMenu(() => dismiss()), []);

  return <div className={className} onClick={onBackdropClick ?? onClose}>{children}</div>;
}
