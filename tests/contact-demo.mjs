import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { fixture } from './fixtures.mjs'
import { contactCases, contactRecord } from './contact-fixture.mjs'
import { decode } from '../src/litematic.ts'
import { network } from '../src/inspection.ts'
import { describeCircuit } from '../src/circuit.ts'
import { encodeRecording, decodeRecording, lensVersion } from '../src/recording.ts'

const input = contactCases()
const f = fixture(input)
const { parts } = decode(f.buffer, f.name)
const { cells } = describeCircuit(parts, network(parts))
const record = contactRecord(cells)
const bytes = await encodeRecording(f.name, f.buffer, record)
const demo = await decodeRecording(bytes)
assert.deepEqual(demo.record, record)
assert.equal(demo.scene.parts.filter((p) => p.kind === 'entity').length, input.labels.length)
writeFileSync('test-output/Contact-' + lensVersion + '.lens', bytes)
console.log('Contact', lensVersion, bytes.length, 'bytes', input.labels.length, 'entities')
