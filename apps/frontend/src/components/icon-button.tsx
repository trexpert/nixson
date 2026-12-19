import type { ButtonHTMLAttributes } from 'react';

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  danger?: boolean;
};

export function IconButton({ className, danger = false, type = 'button', ...props }: IconButtonProps) {
  const classes = ['icon-button', danger && 'danger', className].filter(Boolean).join(' ');

  return <button type={type} className={classes} {...props} />;
}
