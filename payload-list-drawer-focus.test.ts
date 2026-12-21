// @vitest-environment jsdom
/**
 * Reproduces Payload's list drawer losing the search field's focus (@payloadcms/ui 4.0.0-beta.14,
 * unchanged in beta.15 and canary.20261219), with Payload's own useControllableState.
 *
 * ListDrawer's DrawerContent sets a new list view inside startTransition, under a Suspense
 * boundary. The list view (views/List/index.client.js) keeps its table in state:
 * `const [Table] = useControllableState(InitialTable)`, which copies the new prop into state in a
 * useEffect. That setState is not a transition. When the table's server-component chunk has not
 * streamed in yet, the update suspends outside a transition, React hides the boundary's content
 * (display: none) and the focused search field loses focus.
 */
import { createElement as h, lazy, startTransition, Suspense, useEffect, useRef, useState } from "react"
import type { ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { useControllableState } from "@payloadcms/ui/hooks/useControllableState"
import { afterEach, describe, expect, it } from "vitest"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A part of a server-component answer that streams in after `ms` (as a slow, compressed response). */
function streamedLater(ms: number, node: ReactNode): ReactNode {
  const Part = lazy(() => sleep(ms).then(() => ({ default: () => node })))
  return h(Part)
}

/** Payload's list view, cut down: the search field and the table it keeps in state. */
function ListView({ Table }: { Table: ReactNode }) {
  const [table] = useControllableState(Table)
  return h("div", null, h("input", { id: "search" }), table)
}

/** The same list view rendering the table straight from its props. */
function ListViewFromProps({ Table }: { Table: ReactNode }) {
  return h("div", null, h("input", { id: "search" }), Table)
}

/** useControllableState with its copy into state made a transition: a possible fix. */
function useControllableStateInTransition<T>(propValue: T): [T] {
  const [localValue, setLocalValue] = useState(propValue)
  const previous = useRef(propValue)
  useEffect(() => {
    if (Object.is(previous.current, propValue)) return
    previous.current = propValue
    startTransition(() => setLocalValue(propValue))
  }, [propValue])
  return [localValue]
}

function ListViewWithFix({ Table }: { Table: ReactNode }) {
  const [table] = useControllableStateInTransition(Table)
  return h("div", null, h("input", { id: "search" }), table)
}

let showList: (view: ReactNode) => void = () => undefined

/** Payload's ListDrawer DrawerContent, cut down: the list view under a Suspense boundary. */
function DrawerContent({ initial }: { initial: ReactNode }) {
  const [view, setView] = useState(initial)
  showList = setView
  return h(Suspense, { fallback: h("p", null, "loading") }, h("div", { id: "fade-in" }, view))
}

async function searchWhileTableStreams(View: typeof ListView) {
  document.body.innerHTML = '<div id="root"></div>'
  const root = createRoot(document.getElementById("root") as HTMLElement)
  root.render(h(DrawerContent, { initial: h(View, { Table: h("table", null, "first") }) }))
  await sleep(50)
  const search = document.getElementById("search") as HTMLInputElement
  search.focus()

  let hidden = false
  const probe = setInterval(() => {
    if (document.getElementById("fade-in")?.style.display === "none") hidden = true
  }, 5)
  // What DrawerContent's refresh does when the search answer has arrived but its table has not.
  startTransition(() => showList(h(View, { Table: streamedLater(200, h("table", null, "second")) })))
  await sleep(400)
  clearInterval(probe)

  const result = {
    hidden,
    focused: document.activeElement === document.getElementById("search"),
    text: document.getElementById("fade-in")?.textContent,
  }
  root.unmount()
  return result
}

afterEach(() => {
  document.body.innerHTML = ""
})

describe("Payload list drawer: search field focus while results stream", () => {
  it("keeps the list visible and the search field focused", async () => {
    const result = await searchWhileTableStreams(ListView)
    expect(result.text).toBe("second")
    expect(result.hidden).toBe(false)
    expect(result.focused).toBe(true)
  })

  it("does so when the table comes straight from props (control)", async () => {
    const result = await searchWhileTableStreams(ListViewFromProps)
    expect(result.text).toBe("second")
    expect(result.hidden).toBe(false)
    expect(result.focused).toBe(true)
  })

  it("does so when useControllableState copies the prop in a transition (possible fix)", async () => {
    const result = await searchWhileTableStreams(ListViewWithFix)
    expect(result.text).toBe("second")
    expect(result.hidden).toBe(false)
    expect(result.focused).toBe(true)
  })
})
