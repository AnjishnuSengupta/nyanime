import { ViewTransition } from 'react'

/** "Lift the cel": the outgoing page lifts off the table, the new one settles in. */
export function PageTransition({ children }: { children: React.ReactNode }) {
  return (
    <ViewTransition enter="cel-settle" exit="cel-lift" default="none">
      <div>{children}</div>
    </ViewTransition>
  )
}
