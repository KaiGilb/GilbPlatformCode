import { useId, useState } from 'react'

export default function Counter({ start }: { start: number }) {
  const [count, setCount] = useState(start)
  const id = useId()
  return (
    <button type="button" id={id} onClick={() => setCount(count + 1)}>
      count {count}
    </button>
  )
}
