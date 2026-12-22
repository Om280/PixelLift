import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TouchUpEditor } from './TouchUpEditor'

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  // jsdom has no canvas: the editor must cope with a null 2D context.
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
})
afterEach(cleanup)

function setup() {
  const source = { width: 4, height: 3, data: new Uint8ClampedArray(4 * 3 * 4).fill(128), colorSpace: 'srgb' } as ImageData
  const alpha = new Uint8ClampedArray(12).fill(255)
  const onApply = vi.fn()
  const onCancel = vi.fn()
  render(<TouchUpEditor source={source} alpha={alpha} onApply={onApply} onCancel={onCancel} />)
  return { alpha, onApply, onCancel }
}

describe('TouchUpEditor (smoke)', () => {
  it('renders an accessible stage and switches tools by click and hotkey', async () => {
    setup()
    expect(screen.getByRole('application').getAttribute('data-cursor')).toBe('hidden')
    expect(screen.getByTestId('touch-up-tool-erase').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByTestId('touch-up-tool-restore'))
    expect(screen.getByTestId('touch-up-tool-restore').getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(window, { key: 'W', shiftKey: true })
    expect(screen.getByTestId('touch-up-tool-wand-restore').getAttribute('aria-pressed')).toBe('true')
    expect(await screen.findByText('Tolerance')).toBeTruthy() // after the brush controls' exit animation
    fireEvent.keyDown(window, { key: 'b' })
    expect(screen.getByTestId('touch-up-tool-restore').getAttribute('aria-pressed')).toBe('true')
  })

  it('applies a copy of the mask and cancels on Escape when there are no edits', () => {
    const { alpha, onApply, onCancel } = setup()
    fireEvent.click(screen.getByTestId('touch-up-apply'))
    const out = onApply.mock.calls[0][0] as Uint8ClampedArray
    expect(out).not.toBe(alpha)
    expect(Array.from(out)).toEqual(Array.from(alpha))
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledOnce()
  })
})
