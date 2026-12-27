import type {ComponentPropsWithoutRef} from 'react';
import {ChevronDown} from 'lucide-react';

type Props = ComponentPropsWithoutRef<'select'> & {
  wrapperClassName?: string;
  iconSize?: number;
};

/** Native selection, keyboard and form behavior with the Studio field styling. */
export function StudioSelect({wrapperClassName, iconSize = 14, ...props}: Props) {
  return (
    <span className={wrapperClassName ? 'settings-select ' + wrapperClassName : 'settings-select'}>
      <select {...props} />
      <ChevronDown size={iconSize} aria-hidden="true" />
    </span>
  );
}
