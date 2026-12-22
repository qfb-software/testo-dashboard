import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const root = resolve('src/locales')
const [trFiles, enFiles] = await Promise.all(['tr', 'en'].map(async locale => readdir(resolve(root, locale))))
const trSet = new Set(trFiles.filter(file => file.endsWith('.json')))
const enSet = new Set(enFiles.filter(file => file.endsWith('.json')))
const missingFiles = [...trSet].filter(file => !enSet.has(file)).concat([...enSet].filter(file => !trSet.has(file)))
if (missingFiles.length) throw new Error(`Locale module mismatch: ${missingFiles.join(', ')}`)

let total = 0
const bundles = {}
for (const file of [...trSet].sort()) {
  const [tr, en] = await Promise.all(['tr', 'en'].map(async locale => JSON.parse(await readFile(resolve(root, locale, file), 'utf8'))))
  const module = file.replace(/\.json$/, '')
  bundles.tr ??= {}; bundles.en ??= {}
  bundles.tr[module] = tr; bundles.en[module] = en
  const keysTr = Object.keys(tr).sort()
  const keysEn = Object.keys(en).sort()
  const missing = keysTr.filter(key => !Object.hasOwn(en, key))
  const extra = keysEn.filter(key => !Object.hasOwn(tr, key))
  const blank = [...keysEn, ...keysTr].filter((key, index, keys) => keys.indexOf(key) === index && !String(en[key] ?? tr[key] ?? '').trim())
  if (missing.length || extra.length || blank.length) throw new Error(`${file}: missing EN [${missing.join(', ')}], missing TR [${extra.join(', ')}], blank [${blank.join(', ')}]`)
  total += keysTr.length
}

const appSource = await readFile(resolve('src/App.vue'), 'utf8')
const usedKeys = [...appSource.matchAll(/\bt\(['"]([\w.]+)['"]/g)].map(match => match[1])
const unresolved = [...new Set(usedKeys.flatMap(key => ['tr', 'en'].filter(locale => {
  const [module, ...path] = key.split('.')
  return path.length === 0 || path.some(part => !part) || path.reduce((value, part) => value?.[part], bundles[locale]?.[module]) === undefined
}).map(locale => `${locale}:${key}`)))]
if (unresolved.length) throw new Error(`Unresolved translation references: ${unresolved.join(', ')}`)

console.log(`Locale modules matched: ${trSet.size}; translation keys: ${total}; missing locale keys: 0; unresolved UI references: 0`)
