import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateDialogue, ValidationError } from '../lib/validator.ts'

const good = {
  id: 'x',
  captured_at: '2026-05-30T07:42:11Z',
  user_locale: 'en',
  turns: [
    { role: 'user', text: 'hi' },
    { role: 'assistant', text: 'hello' },
  ],
}

test('validator: happy path', () => {
  const d = validateDialogue(good)
  assert.equal(d.id, 'x')
  assert.equal(d.turns.length, 2)
})

test('validator: rejects non-object', () => {
  assert.throws(() => validateDialogue('not an object'), (e: unknown) => e instanceof ValidationError && (e as ValidationError).code === 'E_NOT_OBJECT')
})

test('validator: rejects missing id', () => {
  const { id: _omit, ...rest } = good
  void _omit
  assert.throws(() => validateDialogue(rest), (e: unknown) => e instanceof ValidationError && (e as ValidationError).code === 'E_FIELD_MISSING')
})

test('validator: rejects bad captured_at', () => {
  assert.throws(
    () => validateDialogue({ ...good, captured_at: 'yesterday' }),
    (e: unknown) => e instanceof ValidationError && (e as ValidationError).code === 'E_BAD_DATE',
  )
})

test('validator: rejects bad locale', () => {
  assert.throws(
    () => validateDialogue({ ...good, user_locale: 'de' }),
    (e: unknown) => e instanceof ValidationError && (e as ValidationError).code === 'E_BAD_LOCALE',
  )
})

test('validator: rejects turns < 2', () => {
  assert.throws(
    () => validateDialogue({ ...good, turns: [good.turns[0]] }),
    (e: unknown) => e instanceof ValidationError && (e as ValidationError).code === 'E_TURNS_TOO_FEW',
  )
})

test('validator: rejects turns > 50', () => {
  const tooMany = Array.from({ length: 51 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    text: 'x',
  }))
  assert.throws(
    () => validateDialogue({ ...good, turns: tooMany }),
    (e: unknown) => e instanceof ValidationError && (e as ValidationError).code === 'E_TURNS_TOO_MANY',
  )
})

test('validator: rejects bad turn role', () => {
  assert.throws(
    () => validateDialogue({ ...good, turns: [{ role: 'system', text: 'x' }, good.turns[1]] }),
    (e: unknown) => e instanceof ValidationError && (e as ValidationError).code === 'E_TURN_BAD_ROLE',
  )
})

test('validator: rejects turn text > 4000', () => {
  const big = 'x'.repeat(4001)
  assert.throws(
    () => validateDialogue({ ...good, turns: [{ role: 'user', text: big }, good.turns[1]] }),
    (e: unknown) => e instanceof ValidationError && (e as ValidationError).code === 'E_TURN_TEXT_TOO_LONG',
  )
})

test('validator: accepts topic_hint when string', () => {
  const d = validateDialogue({ ...good, topic_hint: 'patience' })
  assert.equal(d.topic_hint, 'patience')
})
