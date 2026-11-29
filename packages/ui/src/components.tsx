import {Slot} from '@radix-ui/react-slot';
import {cva} from 'class-variance-authority';
import type {VariantProps} from 'class-variance-authority';
import {clsx} from 'clsx';
import type {ClassValue} from 'clsx';
import type {ComponentProps} from 'react';
import {twMerge} from 'tailwind-merge';

// shadcn/ui's Radix source pattern, adapted to the dashboard theme.
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary/85',
        outline:
          'border border-border bg-surface hover:border-muted-foreground/50 hover:bg-muted',
        ghost: 'text-muted-foreground hover:bg-muted hover:text-foreground',
      },
      size: {default: 'h-9 px-3.5', sm: 'h-8 px-2.5 text-xs', icon: 'size-8'},
    },
    defaultVariants: {variant: 'primary', size: 'default'},
  },
);

export function Button({
  className,
  variant,
  size,
  asChild,
  ...props
}: ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {asChild?: boolean}) {
  const Component = asChild ? Slot : 'button';
  return (
    <Component
      data-slot="button"
      className={cn(buttonVariants({variant, size}), className)}
      {...props}
    />
  );
}

const badgeVariants = cva(
  'inline-flex w-fit items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium',
  {
    variants: {
      tone: {
        neutral: 'border-border bg-muted text-muted-foreground',
        success: 'border-emerald-400/20 bg-emerald-400/10 text-emerald-300',
        warning: 'border-amber-400/20 bg-amber-400/10 text-amber-300',
        danger: 'border-rose-400/20 bg-rose-400/10 text-rose-300',
        accent: 'border-primary/25 bg-primary/10 text-primary',
      },
    },
    defaultVariants: {tone: 'neutral'},
  },
);

export function Badge({
  className,
  tone,
  ...props
}: ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({tone}), className)}
      {...props}
    />
  );
}

export function Card({className, ...props}: ComponentProps<'section'>) {
  return (
    <section
      data-slot="card"
      className={cn(
        'min-w-0 rounded-xl border border-border bg-surface',
        className,
      )}
      {...props}
    />
  );
}

export function Input({className, ...props}: ComponentProps<'input'>) {
  return (
    <input
      data-slot="input"
      className={cn(
        'h-9 min-w-0 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
