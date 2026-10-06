import * as React from 'react'
import { cva } from 'class-variance-authority'
import { cn } from './utils'

const badgeVariants = cva(
  'inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-ng focus:ring-offset-2',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-ng text-white',
        secondary: 'border-transparent bg-ng-soft text-ng-deep',
        destructive: 'border-transparent bg-red-50 text-red-700',
        outline: 'text-slate-700',
        warning: 'border-transparent bg-amber-50 text-amber-800',
      },
    },
    defaultVariants: { variant: 'default' },
  }
)

function Badge({ className, variant, ...props }) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />
}

export { Badge, badgeVariants }
