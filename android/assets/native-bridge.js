(() => {
  const pending = []
  let port
  Object.defineProperty(globalThis, 'LifeHost', {
    value: Object.freeze({
      postMessage(request) {
        if (typeof request !== 'string') throw new TypeError('Expected JSON text')
        if (port) port.postMessage(request)
        else pending.push(request)
      }
    })
  })

  function connect(event) {
    if (event.source !== null || event.data !== 'life-diary-native-v1' || event.ports.length !== 1) return
    globalThis.removeEventListener('message', connect)
    port = event.ports[0]
    port.onmessage = ({ data }) => globalThis.onLifeMessage?.(JSON.parse(data))
    for (const request of pending.splice(0)) port.postMessage(request)
  }
  globalThis.addEventListener('message', connect)
})()
