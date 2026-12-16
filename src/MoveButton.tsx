import { useRef, type ComponentPropsWithoutRef, type RefObject } from 'react';
import { useLongPressMenu } from './useLongPressMenu';

type Props = Omit<ComponentPropsWithoutRef<'button'>, 'onClick'> & {
  buttonRef?: RefObject<HTMLButtonElement | null>;
  onChoose: () => void;
  onMenu?: (button: HTMLButtonElement) => void;
};

// Inline notation and continuation buttons share the same mouse, touch and
// keyboard gestures. A database suggestion only has a play action.
export function MoveButton({ buttonRef, onChoose, onMenu, ...props }: Props) {
  const localRef = useRef<HTMLButtonElement>(null);
  const ref = buttonRef ?? localRef;
  const menu = useLongPressMenu(() => {
    if (ref.current) onMenu?.(ref.current);
  }, onChoose, 320);
  return (
    <button type="button" ref={ref} {...props} {...(onMenu ? menu : {
      onClick: onChoose,
      onContextMenu: event => event.preventDefault(),
    })} />
  );
}
