// The first free port from `first` on. "localhost" may mean either address, so a port is free only
// if nothing answers on 127.0.0.1 and nothing answers on ::1.
import { connect } from 'node:net'

const answers = (port, host) =>
  new Promise((resolve) => {
    const socket = connect({ port, host })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })

export async function freePort(first) {
  for (let port = first; port < first + 100; port++) {
    if (!(await answers(port, '127.0.0.1')) && !(await answers(port, '::1'))) return port
  }
  throw new Error(`No free port from ${first} to ${first + 99}.`)
}
