import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../utils/cn';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-white shadow-xs hover:bg-accent-hover active:bg-teal-800 disabled:bg-navy-100 disabled:text-ink-3 disabled:shadow-none',
  secondary:
    'border border-line-strong bg-surface text-ink shadow-xs hover:border-navy-300 hover:bg-surface-hover active:bg-navy-50 disabled:border-line disabled:bg-surface-sunken disabled:text-ink-3 disabled:shadow-none',
  ghost: 'text-ink-2 hover:bg-surface-hover hover:text-ink active:bg-navy-50 disabled:text-ink-3',
  danger:
    'border border-line-strong bg-surface text-danger-ink shadow-xs hover:border-danger-line hover:bg-danger-soft disabled:text-ink-3 disabled:shadow-none',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  // 40px – יעד מגע נוח גם בכפתור "קטן".
  sm: 'min-h-10 px-3 text-[0.8125rem]',
  md: 'min-h-11 px-4 text-sm',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  className,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] duration-150 ease-out active:translate-y-px disabled:cursor-not-allowed disabled:active:translate-y-0',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}
