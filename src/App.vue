<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { setLanguage as persistLanguage, type Language, formatDate, formatNumber, formatPercent } from './i18n'
import LocaleSwitcher from './components/LocaleSwitcher.vue'
import { api, download } from './lib/api'
import { readSheet } from 'read-excel-file/browser'
import writeXlsxFile from 'write-excel-file/browser'

type Branch = { id: number; name: string; country_code?: string | null; branch_type: 'domestic' | 'international'; timezone: string; active: boolean; shift_schedule?: Record<string, { start: string; end: string }> | null }
type Node = { id: number; parent_id: number | null; type: 'folder' | 'form'; title: string; fields: Field[] | null; metadata: Record<string, any>; position: number; active: boolean }
type FieldRule = { name?: string | null; operator: 'gt' | 'gte' | 'lt' | 'lte' | 'eq' | 'neq' | 'contains' | 'not_contains' | 'is_empty' | 'not_empty'; value?: string | number | boolean | null; severity?: 'info' | 'warning' | 'critical'; action?: string | null }
type Field = { id: string; label: string; type: string; required: boolean; options?: string[]; measurement_method_ids?: number[]; help_text?: string; unit?: string; min_entries?: number; rules?: FieldRule[]; warning_min?: number | null; warning_max?: number | null; alarm_min?: number | null; alarm_max?: number | null; corrective_action?: string | null; visible_if?: { field_id: string; equals: boolean | string | null } | null }
type Product = { id: number; name: string; category: string | null; active: boolean }
type MeasurementMethod = { id: number; name: string; active: boolean }
const { t, locale } = useI18n({ useScope: 'global' })
const language = computed(() => locale.value as Language)
watch(language, next => { document.documentElement.lang = next; document.title = t('common.documentTitle') }, { immediate: true })
function setLanguage(next: Language) { persistLanguage(next) }
function shiftLabel(value: string) { return value === '1. Vardiya' ? t('common.shiftOne') : value === '2. Vardiya' ? t('common.shiftTwo') : value }
const allSections = [
  { id: 'overview', icon: '◫', key: 'dashboard.title' }, { id: 'branches', icon: '⌖', key: 'branches.title' },
  { id: 'forms', icon: '☷', key: 'forms.title' }, { id: 'products', icon: '◉', key: 'products.title' }, { id: 'measurement-methods', icon: '⌁', key: 'measurements.title' }, { id: 'library', icon: '▤', key: 'training.title' },
  { id: 'reports', icon: '▥', key: 'reports.title' }, { id: 'team', icon: '♙', key: 'users.title' },
]
const sections = computed(() => (user.value?.role === 'branch_admin' ? allSections.filter(section => ['overview', 'forms', 'reports'].includes(section.id)) : allSections).map(section => ({ ...section, name: t(section.key) })))
const active = ref('overview'), title = computed(() => sections.value.find(s => s.id === (active.value === 'forms_advanced' ? 'forms' : active.value))?.name || t('dashboard.title'))
const treeView = ref<'branches' | 'library'>('branches')
const tokenReady = ref(false), busy = ref(false), error = ref(''), success = ref('')
const fieldSaveState = ref<Record<number, 'saving' | 'saved' | 'error'>>({})
const savedFormDrafts = ref<Record<number, string>>({})
const fieldSaveQueues = new Map<number, Promise<void>>()
const login = ref({ email: '', password: '' }), user = ref<any>(null)
const branches = ref<Branch[]>([]), allBranches = ref<Branch[]>([]), nodes = ref<Node[]>([]), documents = ref<any[]>([]), report = ref<any>(null), monthlyReport = ref<any>(null)
const users = ref<any[]>([])
const products = ref<Product[]>([])
const measurementMethods = ref<MeasurementMethod[]>([])
const measurementMethodDraft = ref({ name: '' })
const editingMeasurementMethodId = ref<number | null>(null)
const productDraft = ref({ name: '', category: '' })
const editingProductId = ref<number | null>(null)
const productSearch = ref('')
const filteredProducts = computed(() => products.value.filter(product => `${product.name} ${product.category || ''}`.toLocaleLowerCase('tr-TR').includes(productSearch.value.toLocaleLowerCase('tr-TR'))))
const branchDraft = ref({ name: '', country_code: 'TR', branch_type: 'domestic' as Branch['branch_type'], timezone: 'Europe/Istanbul' }), branchEdit = ref<Branch | null>(null), reportDate = ref(new Date().toLocaleDateString('en-CA'))
const reportView = ref<'daily' | 'monthly'>('daily'), monthlyBusy = ref(false)
const reportMonth = ref(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`)
const showTranslationModal = ref(false), translationDraft = ref<{ title: string; fields: Field[] }>({ title: '', fields: [] }), translationBusy = ref(false)
const englishDrafts = ref<Record<number, { title: string; fields: Field[] }>>({})
const folderTranslations = ref<Record<number, string>>({}), folderTranslationBusyId = ref<number | null>(null)
const selectedBranch = ref<number | ''>(''), assigned = ref<number[]>([]), branchOverrides = ref<Record<number, { title: string; fields: Field[]; translations?: Record<string, { title: string; fields: Field[] }>; shifts?: string[]; category?: string }>>({}), showCreate = ref(false), nodeDraft = ref({ title: '', type: 'folder' as 'folder' | 'form', parent_id: null as number | null })
const branchCategories = ref<{ id: number; name: string; active: boolean }[]>([]), showBranchCategoryManager = ref(false)
const showBranchFormCreate = ref(false)
const showBranchCopy = ref(false)
const copyTargetBranchId = ref<number | ''>('')
const showSingleFormCopy = ref(false)
const singleFormCopySourceId = ref<number | null>(null)
const branchFormDraft = ref({ title: '', source_form_id: '' as number | '', parent_id: '' as number | '', new_category: '', form_mode: 'required', shifts: ['1. Vardiya', '2. Vardiya'] as string[] })
const newUser = ref({ name: '', email: '', password: '', role: 'branch_user', branch_ids: [] as number[], notify_missing_forms: true })
const upload = ref<File | null>(null), uploadTitle = ref('')
const allForms = computed(() => nodes.value.filter(n => n.type === 'form'))
const sharedForms = computed(() => allForms.value.filter(form => !form.metadata?.branch_scoped))
const editableForms = computed(() => {
  const selected = allForms.value.find(n => n.id === selectedFormId.value)
  return selected && (selectedBranch.value ? (assigned.value.includes(selected.id) && savedAssigned.value.includes(selected.id)) : !selected.metadata?.branch_scoped) ? [selected] : []
})
const roots = computed(() => nodes.value
  .filter(n => {
    if (n.parent_id !== null) return false
    if (n.type === 'form') return true
    if (n.type !== 'folder') return treeView.value === 'branches' || !n.metadata?.branch_scoped
    if (n.metadata?.version_status !== 'archived') return true
    return showArchive.value && n.title.toLocaleLowerCase('tr-TR').includes(archiveSearch.value.toLocaleLowerCase('tr-TR'))
  })
  .sort((a, b) => a.position - b.position))
const quickTitle = ref(''), quickFolderTitle = ref(''), quickFolderId = ref<number | ''>('')
function openFolderCreate() {
  nodeDraft.value = { title: '', type: 'folder', parent_id: null }
  showCreate.value = true
}
async function quickCreate() {
  if (!quickTitle.value.trim()) return
  nodeDraft.value = { title: quickTitle.value.trim(), type: 'form', parent_id: quickFolderId.value || null }
  await createNode()
  quickTitle.value = ''
  selectedBranch.value = ''
}
const quickClosedFolders = ref<number[]>([])
function folderPath(folder: Node): string {
  const names = [folder.title]; const seen = new Set([folder.id]); let parent = folder.parent_id
  while (parent != null && !seen.has(parent)) { const item = nodes.value.find(n => n.id === parent && n.type === 'folder'); if (!item) break; names.unshift(item.title); seen.add(item.id); parent = item.parent_id }
  return names.join(' / ')
}
function toggleQuickFolder(id: number) { quickClosedFolders.value = quickClosedFolders.value.includes(id) ? quickClosedFolders.value.filter(item => item !== id) : [...quickClosedFolders.value, id] }
async function createQuickFolder() {
  if (!quickFolderTitle.value.trim()) return
  try {
    const folder = await api<Node>('/admin/forms', { method: 'POST', body: JSON.stringify({ type: 'folder', title: quickFolderTitle.value.trim(), parent_id: null, position: nodes.value.length }) })
    quickFolderTitle.value = ''; await loadNodes(); quickFolderId.value = folder.id
    success.value = 'Klasör oluşturuldu.'
  } catch (e: any) { error.value = e.message }
}
async function moveQuickForm(node: Node, event: Event) {
  const value = (event.target as HTMLSelectElement).value
  try { const updated = await api<Node>(`/admin/forms/${node.id}`, { method: 'PUT', body: JSON.stringify({ parent_id: value ? Number(value) : null }) }); node.parent_id = updated.parent_id; success.value = 'Form klasörü güncellendi.' }
  catch (e: any) { error.value = e.message; await loadNodes() }
}
async function deleteQuickFolder(folder: Node) {
  if (!window.confirm(`“${folder.title}” klasörü silinsin mi? İçindeki formlar ve alt klasörler üst klasöre taşınır.`)) return
  try {
    await api(`/admin/forms/${folder.id}`, { method: 'DELETE' })
    if (quickFolderId.value === folder.id) quickFolderId.value = folder.parent_id || ''
    await Promise.all([loadNodes(), loadMeasurementMethods()])
    success.value = 'Klasör silindi; içeriği üst klasöre taşındı.'
  } catch (e: any) { error.value = e.message }
}
async function copyQuickFolder(folder: Node) {
  try { await api(`/admin/forms/${folder.id}/copy-folder`, { method: 'POST' }); await loadNodes(); success.value = 'Klasör ve içindeki formlar taslak olarak kopyalandı.' }
  catch (e: any) { error.value = e.message }
}
async function copyQuickForm(node: Node) {
  try {
    const metadata = { ...(node.metadata || {}), version_status: 'draft' }
    const created = await api<Node>('/admin/forms', { method: 'POST', body: JSON.stringify({ type: 'form', parent_id: node.parent_id, title: `${node.title} (Kopya)`.slice(0, 160), fields: cloneFields(node.fields), metadata, position: nodes.value.length }) })
    await loadNodes()
    await loadMeasurementMethods()
    selectedBranch.value = ''
    selectedFormId.value = created.id
    success.value = 'Form taslak olarak kopyalandı. Yayınlamadan önce kontrol edin.'
  } catch (e: any) { error.value = e.message }
}
async function updateFormMode(node: Node, event: Event) {
  const select = event.target as HTMLSelectElement
  const previous = node.metadata.form_mode || 'required'
  try {
    const result = await api<{ form_mode: string }>(`/admin/forms/${node.id}/mode`, { method: 'PUT', body: JSON.stringify({ form_mode: select.value }) })
    node.metadata.form_mode = result.form_mode
    success.value = result.form_mode === 'required' ? 'Form zorunlu olarak ayarlandı.' : 'Form serbest olarak ayarlandı.'
  } catch (e: any) { select.value = previous; error.value = e.message }
}
const formModeDrafts = ref<Record<number, string>>({})
function setFormModeDraft(node: Node, event: Event) {
  formModeDrafts.value[node.id] = (event.target as HTMLSelectElement).value
}
async function saveFormMode(node: Node) {
  const formMode = formModeDrafts.value[node.id]
  if (!formMode || formMode === (node.metadata.form_mode || 'required')) return
  try {
    const result = await api<{ form_mode: string }>(`/admin/forms/${node.id}/mode`, { method: 'PUT', body: JSON.stringify({ form_mode: formMode }) })
    node.metadata.form_mode = result.form_mode
    delete formModeDrafts.value[node.id]
    success.value = result.form_mode === 'required' ? 'Form zorunlu olarak kaydedildi.' : 'Form serbest olarak kaydedildi.'
  } catch (e: any) { error.value = e.message }
}
async function updateShift(node: Node, shift: string, event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  const current = Array.isArray(node.metadata.shifts) ? node.metadata.shifts : []
  node.metadata.shifts = checked ? [...new Set([...current, shift])] : current.filter((value: string) => value !== shift)
  await saveMetadata(node)
}
async function deleteQuickForm(node: Node) {
  if (!window.confirm(`“${node.title}” formu ve şube atamaları silinsin mi? Geçmiş cevap kayıtları raporlarda korunur.`)) return
  try {
    await api(`/admin/forms/${node.id}`, { method: 'DELETE' })
    nodes.value = nodes.value.filter(item => item.id !== node.id)
    assigned.value = assigned.value.filter(id => id !== node.id)
    savedAssigned.value = savedAssigned.value.filter(id => id !== node.id)
    selectedFormId.value = allForms.value[0]?.id ?? null
    success.value = 'Form silindi.'
  } catch (e: any) { error.value = e.message }
}
async function deleteDesignerForm(node: Node) {
  const branchId = selectedBranch.value ? Number(selectedBranch.value) : null
  const isAssigned = branchId !== null && assigned.value.includes(node.id)
  const action = isAssigned && !node.metadata?.branch_scoped ? 'Bu form yalnızca seçili şubeden kaldırılır. Diğer şubelerdeki kopyaları korunur.' : 'Form ve ilişkili atamalar silinir. Geçmiş cevaplar raporlarda korunur.'
  if (!window.confirm(`“${effectiveTitle(node)}” formu kaldırılsın mı? ${action}`)) return
  try {
    if (isAssigned && !node.metadata?.branch_scoped) {
      await api(`/admin/branches/${branchId}/forms`, { method: 'PUT', body: JSON.stringify({ form_ids: assigned.value.filter(id => id !== node.id) }) })
      await loadAssignments()
      selectedFormId.value = assigned.value[0] ?? null
      success.value = 'Form seçili şubeden kaldırıldı.'
    } else {
      await api(`/admin/forms/${node.id}`, { method: 'DELETE' })
      nodes.value = nodes.value.filter(item => item.id !== node.id)
      assigned.value = assigned.value.filter(id => id !== node.id)
      savedAssigned.value = savedAssigned.value.filter(id => id !== node.id)
      selectedFormId.value = allForms.value[0]?.id ?? null
      success.value = 'Form silindi.'
    }
  } catch (e: any) { error.value = e.message }
}
function selectQuickForm(id: number) { selectedBranch.value = ''; selectedFormId.value = id }
const selectedFormId = ref<number | null>(null), showArchive = ref(false), archiveSearch = ref(''), collapsedFolders = ref<number[]>([]), expandedBranchId = ref<number | null>(null)
const showFolderManager = ref(false)
const editingFolderId = ref<number | null>(null), folderNameDraft = ref('')
const allFolders = computed(() => nodes.value.filter(node => node.type === 'folder').sort((a, b) => folderPath(a).localeCompare(folderPath(b), 'tr')))
const savedAssigned = ref<number[]>([])
const assignedForms = computed(() => assigned.value.map(id => allForms.value.find(form => form.id === id)).filter((form): form is Node => !!form))
const assignedFormGroups = computed(() => {
  const groups = new Map<string, { id: string; title: string; forms: Node[]; active: boolean }>()
  for (const form of assignedForms.value) {
    const folder = form.parent_id === null ? null : nodes.value.find(node => node.id === form.parent_id && node.type === 'folder')
    const title = branchOverrides.value[form.id]?.category || form.metadata?.tablet_group || form.metadata?.category || (folder ? folderPath(folder) : 'Kategorisiz formlar')
    const groupId = `category:${title}`
    let group = groups.get(groupId)
    if (!group) {
      group = { id: groupId, title, forms: [], active: branchCategories.value.find(category => category.name.toLocaleLowerCase('tr-TR') === title.toLocaleLowerCase('tr-TR'))?.active ?? true }
      groups.set(groupId, group)
    }
    group.forms.push(form)
  }
  return [...groups.values()]
})
function beginBranchFormDrag(form: Node, event: DragEvent) {
  event.dataTransfer?.setData('application/x-testo-branch-form', String(form.id))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
async function moveBranchFormToCategory(category: string, event: DragEvent) {
  const formId = Number(event.dataTransfer?.getData('application/x-testo-branch-form'))
  const form = assignedForms.value.find(item => item.id === formId)
  if (!form || !selectedBranch.value || branchOverrides.value[formId]?.category === category) return
  try {
    await api(`/admin/branches/${selectedBranch.value}/forms/${formId}/category`, { method: 'PUT', body: JSON.stringify({ category }) })
    if (branchOverrides.value[formId]) branchOverrides.value[formId]!.category = category
    else branchOverrides.value[formId] = { title: form.title, fields: cloneFields(form.fields), category }
    success.value = `“${effectiveTitle(form)}” formu “${category}” kategorisine taşındı.`
  } catch (e: any) { error.value = e.message }
}
async function toggleBranchCategory(category: { id: number; name: string; active: boolean }) {
  try {
    await api(`/admin/branches/${selectedBranch.value}/categories/${category.id}`, { method: 'PUT', body: JSON.stringify({ active: !category.active }) })
    await loadAssignments(true)
    success.value = category.active ? `“${category.name}” bu şubede pasife alındı.` : `“${category.name}” bu şubede aktifleştirildi.`
  } catch (e: unknown) { error.value = e instanceof Error ? e.message : 'Kategori durumu güncellenemedi.' }
}
async function deleteBranchCategory(category: { id: number; name: string }) {
  if (!window.confirm(`“${category.name}” kategorisi yalnızca bu şubeden silinsin mi? Formlar korunup kategorisiz forma taşınacak.`)) return
  try {
    await api(`/admin/branches/${selectedBranch.value}/categories/${category.id}`, { method: 'DELETE' })
    await loadAssignments(true)
    success.value = `“${category.name}” kategorisi silindi; formlar korundu.`
  } catch (e: unknown) { error.value = e instanceof Error ? e.message : 'Kategori silinemedi.' }
}
function beginFolderRename(folder: Node) { editingFolderId.value = folder.id; folderNameDraft.value = folder.title }
async function saveFolderRename(folder: Node) {
  const title = folderNameDraft.value.trim()
  if (!title) { error.value = 'Klasör adı boş bırakılamaz.'; return }
  if (title === folder.title) { editingFolderId.value = null; return }
  try {
    const updated = await api<Node>(`/admin/forms/${folder.id}`, { method: 'PUT', body: JSON.stringify({ title }) })
    folder.title = updated.title || title
    editingFolderId.value = null
    success.value = 'Klasör adı güncellendi.'
  } catch (e: any) { error.value = e.message }
}
function beginBranchCopy(branch: Branch) {
  selectedBranch.value = branch.id
  copyTargetBranchId.value = ''
  showBranchCopy.value = true
}
function beginSingleFormCopy(form: Node) {
  singleFormCopySourceId.value = form.id
  copyTargetBranchId.value = ''
  showSingleFormCopy.value = true
}
async function copySingleForm() {
  const sourceId = selectedBranch.value
  const formId = singleFormCopySourceId.value
  const targetId = copyTargetBranchId.value
  if (!sourceId || !formId || !targetId) return
  try {
    await api(`/admin/branches/${sourceId}/forms/${formId}/copy`, { method: 'POST', body: JSON.stringify({ target_branch_id: targetId }) })
    showSingleFormCopy.value = false
    selectedBranch.value = targetId
    expandedBranchId.value = targetId
    await loadNodes()
    await loadAssignments()
    success.value = `Form ${branches.value.find(branch => branch.id === targetId)?.name || 'hedef şubeye'} kopyalandı.`
  } catch (e: any) { error.value = e.message }
}
async function copyBranchForms() {
  const sourceId = selectedBranch.value
  const targetId = copyTargetBranchId.value
  if (!sourceId || !targetId) return
  try {
    const result = await api<{ copied: number; skipped: number }>(`/admin/branches/${sourceId}/copy-forms`, { method: 'POST', body: JSON.stringify({ target_branch_id: targetId }) })
    showBranchCopy.value = false
    selectedBranch.value = targetId
    expandedBranchId.value = targetId
    await loadAssignments()
    success.value = `${result.copied} form hedef şubeye kopyalandı${result.skipped ? `, ${result.skipped} daha önce kopyalandığı için atlandı` : ''}.`
  } catch (e: any) { error.value = e.message }
}
function beginBranchFormCreate(branch: Branch) {
  selectedBranch.value = branch.id
  expandedBranchId.value = branch.id
  branchFormDraft.value = { title: '', source_form_id: '', parent_id: '', new_category: '', form_mode: 'required', shifts: ['1. Vardiya', '2. Vardiya'] }
  showBranchFormCreate.value = true
}
function selectBranchFormTemplate() {
  const source = sharedForms.value.find(form => form.id === branchFormDraft.value.source_form_id)
  branchFormDraft.value = {
    ...branchFormDraft.value,
    title: source?.title || '',
    parent_id: source?.parent_id || '',
    new_category: '',
    form_mode: source?.metadata?.form_mode || 'required',
  }
}
async function createBranchForm() {
  const branchId = selectedBranch.value
  if (!branchId || !branchFormDraft.value.title.trim() || !branchFormDraft.value.shifts.length) return
  if (!branchFormDraft.value.source_form_id && !branchFormDraft.value.parent_id && !branchFormDraft.value.new_category.trim()) { error.value = 'Yeni form için bir üst kategori seçin veya kategori adı oluşturun.'; return }
  try {
    const created = await api<Node>(`/admin/branches/${branchId}/forms`, {
      method: 'POST',
      body: JSON.stringify({ ...branchFormDraft.value, title: branchFormDraft.value.title.trim() || null, source_form_id: branchFormDraft.value.source_form_id || null, parent_id: branchFormDraft.value.source_form_id ? null : (branchFormDraft.value.parent_id || null), new_category: branchFormDraft.value.source_form_id ? '' : branchFormDraft.value.new_category.trim() }),
    })
    showBranchFormCreate.value = false
    await loadNodes()
    selectedFormId.value = created.id
    success.value = `“${created.title}” seçili şubeye eklendi. Şimdi sorularını oluşturabilirsiniz.`
  } catch (e: any) { error.value = e.message }
}
async function toggleBranchNode(branch: Branch) {
  if (expandedBranchId.value === branch.id) { expandedBranchId.value = null; return }
  expandedBranchId.value = branch.id
  selectedBranch.value = branch.id
  await loadAssignments()
}
async function showFormLibrary() {
  treeView.value = 'library'
  selectedBranch.value = ''
  await loadAssignments(false)
}
function toggleFolder(id: number) { collapsedFolders.value = collapsedFolders.value.includes(id) ? collapsedFolders.value.filter(folderId => folderId !== id) : [...collapsedFolders.value, id] }
const archivedCount = computed(() => nodes.value.filter(n => n.type === 'folder' && n.metadata?.version_status === 'archived').length)
const reportShift = ref('1. Vardiya'), reportBranchId = ref<number | ''>('')
const shiftReportBranches = computed(() => (report.value?.branches || []).filter((b: any) => !reportBranchId.value || b.branch_id === reportBranchId.value).map((b: any) => ({ ...b, forms: b.forms.filter((f: any) => !f.shifts?.length || f.shifts.includes(reportShift.value)).map((f: any) => { const entry = f.submissions_by_shift?.[reportShift.value] || null; const history = f.submission_history_by_shift?.[reportShift.value] || []; const current = entry ? { ...entry, answer_rows: (f.submission?.answer_rows || []).map((row: any) => ({ ...row, value: entry.answers?.[row.id] ?? null, note: entry.notes?.[row.id] ?? null, measurement_method: entry.answers?.__measurement_methods?.[row.id] ?? null })) } : null; const entries = history.map((item: any) => ({ ...item, answer_rows: item.answer_rows || [] })); if (current && !entries.some((item: any) => current.id != null ? String(item.id) === String(current.id) : item.submitted_at === current.submitted_at)) entries.push(current); entries.sort((a: any, b: any) => new Date(b.submitted_at || 0).getTime() - new Date(a.submitted_at || 0).getTime()); return { ...f, submission_history: history, submission_entries: entries, submission: current } }) })))
function reportCategoryForForm(formId: number): string {
  const form = nodes.value.find(node => node.id === formId && node.type === 'form')
  const seen = new Set<number>()
  let parentId = form?.parent_id ?? null
  let rootFolder: Node | undefined
  while (parentId !== null && !seen.has(parentId)) {
    seen.add(parentId)
    const parent = nodes.value.find(node => node.id === parentId && node.type === 'folder')
    if (!parent) break
    rootFolder = parent
    parentId = parent.parent_id
  }
  return rootFolder?.title || form?.metadata?.category || form?.metadata?.tablet_group || 'Genel'
}
const reportCategoryGroups = computed(() => {
  const groups = new Map<string, { name: string; branches: any[] }>()
  for (const branch of shiftReportBranches.value) {
    const branchGroups = new Map<string, any[]>()
    for (const form of branch.forms) {
      const name = reportCategoryForForm(form.id)
      const forms = branchGroups.get(name) || []
      forms.push(form)
      branchGroups.set(name, forms)
    }
    for (const [name, forms] of branchGroups) {
      let group = groups.get(name)
      if (!group) {
        group = { name, branches: [] }
        groups.set(name, group)
      }
      group.branches.push({ ...branch, forms })
    }
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'))
})
const overviewShiftBranches = computed(() => (report.value?.branches || []).map((branch: any) => { const forms = branch.forms.filter((form: any) => form.form_mode !== 'optional' && (!form.shifts?.length || form.shifts.includes(reportShift.value))); const done = forms.filter((form: any) => form.submissions_by_shift?.[reportShift.value]).length; return { id: branch.branch_id, name: branch.branch, total: forms.length, done } }))
function openShiftReport(id: number) { reportBranchId.value = id; reportView.value = 'daily'; active.value = 'reports'; loadReport() }
const completedCount = computed(() => shiftReportBranches.value.reduce((sum: number, b: any) => sum + b.forms.filter((f: any) => f.form_mode !== 'optional' && f.submission).length, 0))
const requiredCount = computed(() => shiftReportBranches.value.reduce((sum: number, b: any) => sum + b.forms.filter((f: any) => f.form_mode !== 'optional').length, 0))
const submittedFormCount = computed(() => shiftReportBranches.value.reduce((sum: number, branch: any) => sum + branch.forms.filter((form: any) => form.submission).length, 0))
const missingFormCount = computed(() => shiftReportBranches.value.reduce((sum: number, branch: any) => sum + branch.forms.filter((form: any) => form.form_mode !== 'optional' && !form.submission).length, 0))
const riskyFormCount = computed(() => shiftReportBranches.value.reduce((sum: number, branch: any) => sum + branch.forms.filter((form: any) => reportRiskCount(form) > 0).length, 0))
function branchRequiredStats(branch: any) { const forms = branch.forms.filter((form: any) => form.form_mode !== 'optional'); const completed = forms.filter((form: any) => form.submission).length; return { completed, total: forms.length, percent: forms.length ? Math.round(completed / forms.length * 100) : 0 } }
function reportAnswerCount(form: any) { return form.submission?.answer_rows.filter((answer: any) => answer.value !== null && answer.value !== '').length || 0 }
function reportRiskCount(form: any) { return form.submission?.answer_rows.filter((answer: any) => isCritical(answer) || isRisky(answer)).length || 0 }
function reportRiskAnswers(form: any) { return (form.submission?.answer_rows || []).filter((answer: any) => isCritical(answer) || isRisky(answer)) }
function reportSubmissionNumber(form: any, index: unknown) { return (form.submission_entries?.length || 1) - Number(index) }
function reportTime(value?: string | null) { return value ? formatDate(value, language.value, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—' }

function clearMessages() { error.value = ''; success.value = '' }
async function load() {
  clearMessages()
  try {
    const result = await api<{ user: any }>('/me')
    user.value = result.user || result
    tokenReady.value = true
    const [list, registry] = await Promise.all([api<Branch[]>('/branches'), api<Branch[]>('/admin/branches')]); branches.value = user.value?.role === 'branch_admin' ? registry : list; allBranches.value = registry
    if (!localStorage.getItem('safecheck-admin-language')) {
      const locationBranch = branches.value.find(branch => (branch.country_code && branch.country_code.toUpperCase() !== 'TR') || branch.branch_type === 'international') || branches.value[0]
      if (locationBranch) setLanguage(locationBranch.country_code ? (locationBranch.country_code.toUpperCase() === 'TR' ? 'tr' : 'en') : locationBranch.branch_type === 'international' ? 'en' : 'tr')
    }
    await loadNodes()
    if (active.value === 'library' || active.value === 'overview') await loadDocuments()
    if (active.value === 'reports' || active.value === 'overview') await loadReport()
  } catch (e: any) { if (e.message.includes('(401)') || e.message === 'Unauthenticated.') { tokenReady.value = false; user.value = null; error.value = '' } else error.value = e.message }
}
async function signIn() {
  busy.value = true; clearMessages()
  try { const result = await api<{ user: any }>('/login', { method: 'POST', body: JSON.stringify(login.value) }); tokenReady.value = true; user.value = result.user; await load() }
  catch (e: any) { error.value = e.message } finally { busy.value = false }
}
async function logout() { try { await api('/logout', { method: 'POST' }) } catch {} tokenReady.value = false; user.value = null }
async function loadNodes() { nodes.value = await api<Node[]>('/admin/forms'); nodes.value.forEach(node => { if (node.type === 'form' && !node.metadata) node.metadata = {} }); allForms.value.forEach(node => { savedFormDrafts.value[node.id] = JSON.stringify({ title: node.title, fields: cloneFields(node.fields) }) }); if (!selectedFormId.value) selectedFormId.value = allForms.value[0]?.id || null; if (selectedBranch.value) await loadAssignments() }
async function loadDocuments() { documents.value = await api<any[]>('/documents') }
async function loadUsers() { users.value = await api<any[]>('/admin/users') }
async function loadAssignments(preserveSelection = false) {
  if (!selectedBranch.value) {
    assigned.value = []
    savedAssigned.value = []
    branchOverrides.value = {}
    englishDrafts.value = {}
    folderTranslations.value = {}
    branchCategories.value = []
    return
  }
  const result = await api<{ form_ids: number[]; folder_translations?: Record<number, string>; categories: { id: number; name: string; active: boolean }[]; overrides: Record<number, { title: string; fields: Field[]; translations?: Record<string, { title: string; fields: Field[] }>; shifts?: string[]; category?: string }> }>(`/admin/branches/${selectedBranch.value}/forms`)
  assigned.value = [...result.form_ids]
  savedAssigned.value = [...result.form_ids]
  branchOverrides.value = result.overrides
  branchCategories.value = result.categories.map(category => ({ ...category, active: Boolean(category.active) }))
  folderTranslations.value = Object.fromEntries(Object.entries(result.folder_translations || {}).map(([id, value]) => [Number(id), value]))
  englishDrafts.value = Object.fromEntries(allForms.value.filter(node => node.type === 'form').map(node => {
    const sourceFields = cloneFields(result.overrides[node.id]?.fields || node.fields)
    const saved = result.overrides[node.id]?.translations?.EN
    return [node.id, {
      title: saved?.title || '',
      fields: sourceFields.map(field => {
        const translated = saved?.fields?.find(item => item.id === field.id)
        return { ...field, label: translated?.label || '', help_text: translated?.help_text || '' }
      }),
    }]
  }))
  assigned.value.forEach(id => {
    const node = allForms.value.find(item => item.id === id)
    if (node) savedFormDrafts.value[id] = JSON.stringify({ title: effectiveTitle(node), fields: cloneFields(effectiveFields(node)) })
  })
  if (!preserveSelection && !assigned.value.includes(selectedFormId.value || -1)) selectedFormId.value = assigned.value[0] || null
}
async function saveFolderTranslation(folder: Node) {
  if (!selectedBranch.value) return
  try {
    await api(`/admin/branches/${selectedBranch.value}/folder-translations`, {
      method: 'PUT',
      body: JSON.stringify({ folder_id: folder.id, translation: folderTranslations.value[folder.id] || '' }),
    })
    success.value = 'Klasörün İngilizce adı kaydedildi.'
  } catch (e: any) { error.value = e.message }
}
async function translateFolder(folder: Node) {
  if (!selectedBranch.value) return
  folderTranslationBusyId.value = folder.id
  try {
    const result = await api<{ id: number; translation: string }>(`/admin/branches/${selectedBranch.value}/folders/${folder.id}/translate`, { method: 'POST' })
    folderTranslations.value[folder.id] = result.translation
    success.value = 'Klasör adı İngilizceye çevrildi.'
  } catch (e: any) { error.value = e.message } finally { folderTranslationBusyId.value = null }
}
async function translateForm(node: Node) {
  const branch = allBranches.value.find(item => item.id === selectedBranch.value)
  if (!selectedBranch.value) return
  if (!branch || branch.branch_type !== 'international') {
    error.value = 'Önce şube ayarlarından “Yurt dışı şube” seçeneğini etkinleştirin.'
    return
  }
  translationBusy.value = true
  try {
    const result = await api<{ title: string; fields: Field[] }>(`/admin/branches/${branch.id}/forms/${node.id}/translate`, { method: 'POST' })
    branchOverrides.value[node.id] = { ...branchOverrides.value[node.id], title: effectiveTitle(node), fields: cloneFields(effectiveFields(node)), translations: { ...branchOverrides.value[node.id]?.translations, EN: result } }
    translationDraft.value = cloneTranslation(result)
    englishDrafts.value[node.id] = cloneTranslation(result)
    showTranslationModal.value = true
    success.value = 'İngilizce alanlar oluşturuldu. İsterseniz metinleri düzenleyip kaydedin.'
  } catch (e: any) { error.value = e.message } finally { translationBusy.value = false }
}
function openTranslation(node: Node) {
  translationDraft.value = cloneTranslation(ensureEnglishTranslation(node))
  showTranslationModal.value = true
}
function hasEnglishTranslation(node: Node) {
  const translation = branchOverrides.value[node.id]?.translations?.EN
  return Boolean(
    translation?.title?.trim()
    || translation?.fields?.some(field => field.label?.trim() || field.help_text?.trim() || field.options?.some(option => option?.trim())),
  )
}
async function saveTranslation(node: Node) {
  if (!selectedBranch.value) return
  const current = branchOverrides.value[node.id] || { title: effectiveTitle(node), fields: cloneFields(effectiveFields(node)) }
  const translations = { ...current.translations, EN: cloneTranslation(translationDraft.value) }
  try {
    await api(`/admin/branches/${selectedBranch.value}/forms/${node.id}`, { method: 'PUT', body: JSON.stringify({ title: current.title, fields: current.fields, translations }) })
    branchOverrides.value[node.id] = { ...current, translations }
    englishDrafts.value[node.id] = cloneTranslation(translationDraft.value)
    showTranslationModal.value = false
    success.value = 'Form çevirisi kaydedildi.'
  } catch (e: any) { error.value = e.message }
}
function ensureEnglishTranslation(node: Node) {
  const baseFields = cloneFields(effectiveFields(node))
  const saved = englishDrafts.value[node.id] || branchOverrides.value[node.id]?.translations?.EN
  const fields = baseFields.map(field => {
    const translated = saved?.fields?.find(item => item.id === field.id)
    return { ...field, label: translated?.label || '', help_text: translated?.help_text || '', options: field.options?.map((_, index) => translated?.options?.[index] || '') }
  })
  const value = { title: saved?.title || '', fields }
  englishDrafts.value[node.id] = value
  return value
}
function englishQuestion(node: Node, index: number): Field { return englishDrafts.value[node.id]?.fields[index] || { id: '', label: '', type: 'text', required: false } }
function setEnglishOption(field: Field, optionIndex: number, event: Event) {
  const input = event.target as HTMLInputElement
  const options = [...(field.options || [])]
  options[optionIndex] = input.value
  field.options = options
}
function cloneTranslation(value: { title: string; fields: Field[] }) { return { title: value.title || '', fields: cloneFields(value.fields) } }
async function saveEnglishFields(node: Node) { translationDraft.value = cloneTranslation(ensureEnglishTranslation(node)); await saveTranslation(node) }
async function updateAssignedShift(node: Node, shift: string, event: Event) {
  if (!selectedBranch.value) return
  const input = event.target as HTMLInputElement
  const stored = branchOverrides.value[node.id]?.shifts || []
  const original = stored.length ? stored : ['1. Vardiya', '2. Vardiya']
  const next = input.checked ? [...new Set([...original, shift])] : original.filter(item => item !== shift)
  if (!next.length) { input.checked = true; error.value = 'En az bir vardiya seçin.'; return }
  try { await api(`/admin/branches/${selectedBranch.value}/forms/${node.id}/shifts`, { method: 'PUT', body: JSON.stringify({ shifts: next }) }); if (branchOverrides.value[node.id]) branchOverrides.value[node.id]!.shifts = next; success.value = 'Şubeye özel vardiyalar kaydedildi.' }
  catch (e: any) { input.checked = !input.checked; error.value = e.message }
}
function effectiveTitle(node: Node) { return selectedBranch.value && assigned.value.includes(node.id) ? branchOverrides.value[node.id]?.title || node.title : node.title }
function effectiveFields(node: Node) { return selectedBranch.value && assigned.value.includes(node.id) ? branchOverrides.value[node.id]?.fields || node.fields || [] : node.fields || [] }
function cloneFields(fields: Field[] | null | undefined): Field[] { return (fields || []).map(field => ({ ...field, options: field.options ? [...field.options] : undefined })) }
function formDraftSnapshot(node: Node) { return JSON.stringify({ title: effectiveTitle(node), fields: cloneFields(effectiveFields(node)) }) }
function hasUnsavedFormChanges(node: Node) { return savedFormDrafts.value[node.id] !== formDraftSnapshot(node) }
async function updateNodeTitle(node: Node, event: Event) { const value = (event.target as HTMLInputElement).value; if (selectedBranch.value && assigned.value.includes(node.id)) { if (!savedAssigned.value.includes(node.id)) { error.value = 'Formu düzenlemek için önce seçili şubeye ekleyin.'; return } const current = { title: effectiveTitle(node), fields: cloneFields(effectiveFields(node)) }; current.title = value; branchOverrides.value[node.id] = current; await saveFields(node) } else { node.title = value; await saveFields(node) } }
async function createBranch() { try { const item = await api<Branch>('/admin/branches', { method: 'POST', body: JSON.stringify(branchDraft.value) }); allBranches.value.push(item); branches.value.push(item); branchDraft.value = { name: '', country_code: 'TR', branch_type: 'domestic', timezone: 'Europe/Istanbul' }; success.value = 'Şube oluşturuldu.' } catch (e: any) { error.value = e.message } }
function editBranch(branch: Branch) {
  const schedule = Object.fromEntries(
    Object.entries(branch.shift_schedule || {}).map(([shift, hours]) => [shift, { ...hours }]),
  )
  branchEdit.value = {
    ...branch,
    shift_schedule: {
      '1. Vardiya': { start: '00:00', end: '12:00' },
      '2. Vardiya': { start: '12:00', end: '00:00' },
      ...schedule,
    },
  }
}
function cancelBranchEdit() { branchEdit.value = null }
async function saveBranchEdit() { if (!branchEdit.value) return; try { const updated = await api<Branch>(`/admin/branches/${branchEdit.value.id}`, { method: 'PUT', body: JSON.stringify({ name: branchEdit.value.name, country_code: branchEdit.value.country_code, branch_type: branchEdit.value.branch_type, timezone: branchEdit.value.timezone, shift_schedule: branchEdit.value.shift_schedule }) }); allBranches.value = allBranches.value.map(branch => branch.id === updated.id ? updated : branch); branches.value = branches.value.map(branch => branch.id === updated.id ? updated : branch); branchEdit.value = null; success.value = 'Şube bilgileri güncellendi.' } catch (e: any) { error.value = e.message } }
async function toggleBranchActive(branch: Branch) { try { const updated = await api<Branch>(`/admin/branches/${branch.id}`, { method: 'PUT', body: JSON.stringify({ active: !branch.active }) }); allBranches.value = allBranches.value.map(item => item.id === updated.id ? updated : item); branches.value = updated.active ? [...branches.value.filter(item => item.id !== updated.id), updated].sort((a, b) => a.name.localeCompare(b.name, 'tr')) : branches.value.filter(item => item.id !== updated.id); success.value = updated.active ? 'Şube aktifleştirildi.' : 'Şube pasife alındı; kayıtları korundu.' } catch (e: any) { error.value = e.message } }
async function removeBranch(branch: Branch) { if (!window.confirm(`“${branch.name}” şubesi kalıcı olarak silinsin mi? Şubeye ait form atamaları, vardiya raporları ve geçmiş cevaplar da silinir. Bu işlem geri alınamaz.`)) return; try { await api(`/admin/branches/${branch.id}?confirm_cascade=1`, { method: 'DELETE' }); allBranches.value = allBranches.value.filter(item => item.id !== branch.id); branches.value = branches.value.filter(item => item.id !== branch.id); if (selectedBranch.value === branch.id) { selectedBranch.value = ''; assigned.value = []; savedAssigned.value = []; branchOverrides.value = {} } success.value = 'Şube ve ilişkili kayıtları silindi.' } catch (e: any) { error.value = e.message } }
async function createNode() {
  try { const created = await api<Node>('/admin/forms', { method: 'POST', body: JSON.stringify({ ...nodeDraft.value, fields: nodeDraft.value.type === 'form' ? [] : null, position: nodes.value.length }) }); showCreate.value = false; nodeDraft.value = { title: '', type: 'folder', parent_id: null }; await loadNodes(); if (created.type === 'form') selectedFormId.value = created.id; success.value = created.type === 'folder' ? 'Klasör oluşturuldu.' : 'Form şablonu oluşturuldu.' }
  catch (e: any) { error.value = e.message }
}
function dragStart(node: Node, event: DragEvent) { event.dataTransfer?.setData('text/plain', String(node.id)); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move' }
async function dropNode(target: Node | null, event: DragEvent) {
  event.preventDefault(); const id = Number(event.dataTransfer?.getData('text/plain')); const moving = nodes.value.find(n => n.id === id); if (!moving || moving.id === target?.id) return
  if (selectedBranch.value && moving.type === 'form' && target?.type === 'form' && moving.parent_id === target.parent_id && assigned.value.includes(moving.id) && assigned.value.includes(target.id)) {
    const siblings = childNodes(moving.parent_id); const ids = siblings.filter(n => n.type === 'form' && assigned.value.includes(n.id)).map(n => n.id); const from = ids.indexOf(moving.id); const to = ids.indexOf(target.id); ids.splice(to, 0, ...ids.splice(from, 1)); const next = [...assigned.value]; const slots = next.map((value, index) => ids.includes(value) ? index : -1).filter(index => index >= 0); slots.forEach((slot, index) => { if (ids[index] !== undefined) next[slot] = ids[index] }); assigned.value = next; return
  }
  const parentId: number | null = target?.type === 'folder' ? target.id : (target?.parent_id ?? null)
  moving.parent_id = parentId; const peers = nodes.value.filter(n => n.parent_id === parentId && n.id !== moving.id); const at = target ? peers.findIndex(n => n.id === target.id) : peers.length; peers.splice(at < 0 ? peers.length : at, 0, moving); peers.forEach((n, i) => { n.position = i })
  try { await api('/admin/forms/reorder', { method: 'PUT', body: JSON.stringify({ items: nodes.value.map(n => ({ id: n.id, parent_id: n.parent_id, position: n.position })) }) }); await loadNodes() } catch (e: any) { error.value = e.message; await loadNodes() }
}
function childNodes(parentId: number | null) { return nodes.value.filter(n => n.parent_id === parentId && (treeView.value === 'branches' || !n.metadata?.branch_scoped)).sort((a, b) => { if (selectedBranch.value && a.type === 'form' && b.type === 'form') { const ai = assigned.value.indexOf(a.id), bi = assigned.value.indexOf(b.id); if (ai >= 0 && bi >= 0) return ai - bi } return a.position - b.position }) }
const excelColumns = ['Soru ID', 'Soru metni', 'Cevap türü', 'Zorunlu', 'Seçenekler (virgülle ayırın)', 'Tablet talimatı', 'Birim', 'Minimum kayıt'] as const
const excelTypeLabels: Record<string, string> = { text: 'Metin', number: 'Sayı', date: 'Tarih', date_time: 'Tarih ve saat', end: 'Bitiş tarihi ve saati', temperature: 'Sıcaklık', checkbox: 'Evet/Hayır', select: 'Seçenekli' }
const excelTypeValues: Record<string, string> = { 'metin': 'text', 'text': 'text', 'sayı': 'number', 'sayi': 'number', 'number': 'number', 'tarih': 'date', 'tarih / skt': 'date', 'date': 'date', 'tarih ve saat': 'date_time', 'date_time': 'date_time', 'bitiş': 'end', 'bitis': 'end', 'bitiş tarihi ve saati': 'end', 'bitis tarihi ve saati': 'end', 'end': 'end', 'sıcaklık': 'temperature', 'sicaklik': 'temperature', 'manuel sıcaklık': 'temperature', 'temperature': 'temperature', 'evet/hayır': 'checkbox', 'evet / hayır': 'checkbox', 'checkbox': 'checkbox', 'seçenekli': 'select', 'secenekli': 'select', 'seçenekli cevap': 'select', 'select': 'select' }
function excelRows(fields: Field[]) { return fields.map(field => [field.id, field.label, excelTypeLabels[field.type] || 'Metin', field.required ? 'Evet' : 'Hayır', (field.options || []).join(', '), field.help_text || '', field.unit || '', field.min_entries ?? '']) }
async function downloadFormTemplate(node: Node) {
  const fields = effectiveFields(node)
  const questionRows = fields.length ? excelRows(fields) : [['soru_1', 'Örnek soru', 'Evet/Hayır', 'Evet', '', '', '', '']]
  const guides = [
    ['SafeCheck form soru şablonu'],
    ['Mevcut satırları düzenleyebilir veya yeni satırlar ekleyebilirsiniz. Soru ID boş bırakılırsa otomatik oluşturulur.'],
    ['Cevap türü: Metin, Sayı, Tarih, Sıcaklık, Evet/Hayır veya Seçenekli'],
    ['Zorunlu: Evet/Hayır'],
    ['Seçenekli soru için en az iki seçeneği virgülle ayırın.'],
    ['Boş soru satırları aktarılmaz. En fazla 80 soru aktarılabilir.'],
  ]
  const data = [
    { data: [excelColumns.map(value => ({ value, fontWeight: 'bold' as const })), ...questionRows.map(row => row.map(value => ({ value })))], sheet: 'Sorular', columns: [18, 52, 20, 12, 36, 48, 14, 18].map(width => ({ width })), stickyRowsCount: 1 },
    { data: guides.map(row => row.map(value => ({ value }))), sheet: 'Kullanım', columns: [{ width: 105 }] },
  ]
  const blob = await writeXlsxFile(data).toBlob()
  const url = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = url; link.download = `safecheck-form-${node.title.toLocaleLowerCase('tr-TR').replace(/[^a-z0-9]+/g, '-')}-sablon.xlsx`; link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
function parseExcelBoolean(value: unknown) { const normalized = String(value ?? '').trim().toLocaleLowerCase('tr-TR'); return ['evet', 'yes', 'true', '1', 'zorunlu'].includes(normalized) }
async function importFormExcel(node: Node, event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    if (!/\.xlsx$/i.test(file.name)) throw new Error('Lütfen .xlsx formatında Excel dosyası seçin.')
    const rows = await readSheet(file, { trim: true }) as unknown[][]
    if (!rows.length) throw new Error('Excel sayfasında soru satırı bulunamadı.')
    const headerRow = rows[0]?.map(value => String(value ?? '').trim()) || []
    const column = (key: string, aliases: string[] = []) => {
      const index = headerRow.findIndex(header => [key, ...aliases].some(name => header.toLocaleLowerCase('tr-TR') === name.toLocaleLowerCase('tr-TR')))
      if (index < 0) throw new Error(`Excel şablonunda “${key}” sütunu bulunamadı.`)
      return index
    }
    const columns = { id: column('Soru ID', ['ID', 'id']), label: column('Soru metni', ['Soru', 'Soru adı', 'label']), type: column('Cevap türü', ['Tür', 'type']), required: column('Zorunlu', ['Zorunlu mu?', 'required']), options: column('Seçenekler (virgülle ayırın)', ['Seçenekler', 'options']), help: column('Tablet talimatı', ['Açıklama', 'help_text']), unit: column('Birim', ['unit']), min: column('Minimum kayıt', ['min_entries']) }
    const imported: Field[] = []
    for (let index = 1; index < rows.length; index++) {
      const row = rows[index] || []
      const label = String(row[columns.label] ?? '').trim()
      if (!label) continue
      const typeText = String(row[columns.type] ?? 'Metin').trim().toLocaleLowerCase('tr-TR')
      const type = excelTypeValues[typeText]
      if (!type) throw new Error(`${index + 2}. satırdaki cevap türü tanınmıyor: ${typeText}`)
      const rawId = String(row[columns.id] ?? '').trim()
      const id = rawId ? rawId.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9_-]/g, '_') : `excel_soru_${Date.now()}_${index}`
      const choices = String(row[columns.options] ?? '').split(',').map(value => value.trim()).filter(Boolean)
      if (type === 'select' && choices.length < 2) throw new Error(`${index + 2}. satırdaki seçenekli soru en az iki seçenek içermeli.`)
      const min = Number(row[columns.min])
      imported.push({ id: id.slice(0, 100), label, type, required: parseExcelBoolean(row[columns.required]), options: type === 'select' ? choices : undefined, help_text: String(row[columns.help] ?? '').trim(), unit: String(row[columns.unit] ?? '').trim(), min_entries: Number.isInteger(min) && min > 0 ? min : undefined })
    }
    if (!imported.length) throw new Error('Soru metni dolu en az bir satır ekleyin.')
    if (imported.length > 80) throw new Error('Bir forma en fazla 80 soru aktarılabilir.')
    if (new Set(imported.map(field => field.id)).size !== imported.length) throw new Error('Soru ID değerleri benzersiz olmalı; tekrarlanan ID var.')
    if (selectedBranch.value && assigned.value.includes(node.id)) {
      const override = branchOverrides.value[node.id]
      const current = { title: override?.title || node.title, fields: imported, translations: {} }
      await api(`/admin/branches/${selectedBranch.value}/forms/${node.id}`, { method: 'PUT', body: JSON.stringify(current) })
      branchOverrides.value[node.id] = current
    } else {
      await api(`/admin/forms/${node.id}`, { method: 'PUT', body: JSON.stringify({ fields: imported }) })
      node.fields = imported
    }
    success.value = `${imported.length} soru “${effectiveTitle(node)}” formuna aktarıldı.`
  } catch (e: any) { error.value = e.message || 'Excel dosyası okunamadı.' }
}
function addField(node: Node, label = 'Yeni soru') { if (selectedBranch.value && assigned.value.includes(node.id) && !branchOverrides.value[node.id]) branchOverrides.value[node.id] = { title: node.title, fields: cloneFields(node.fields) }; if (!selectedBranch.value && !node.fields) node.fields = []; const fields = effectiveFields(node); fields.push({ id: `soru_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, label, type: 'checkbox', required: true, help_text: '' }); persistFields(node) }
function addSourceQuestion(node: Node, prompt: string) { addField(node, prompt) }
function canEditQuestions(node: Node) { return !selectedBranch.value || (assigned.value.includes(node.id) && savedAssigned.value.includes(node.id)) }
function removeField(node: Node, index: number) { effectiveFields(node).splice(index, 1); persistFields(node) }
function moveField(node: Node, index: number, offset: -1 | 1) {
  const fields = effectiveFields(node)
  const destination = index + offset
  if (destination < 0 || destination >= fields.length) return
  const [field] = fields.splice(index, 1)
  if (!field) return
  fields.splice(destination, 0, field)
  void persistFields(node)
}
async function persistFields(node: Node) {
  const previous = fieldSaveQueues.get(node.id) || Promise.resolve()
  fieldSaveState.value[node.id] = 'saving'
  const queued = previous.catch(() => undefined).then(async () => {
    try {
      if (selectedBranch.value && assigned.value.includes(node.id)) {
        const current = { title: effectiveTitle(node), fields: cloneFields(effectiveFields(node)), translations: branchOverrides.value[node.id]?.translations || {} }
        branchOverrides.value[node.id] = current
        await api(`/admin/branches/${selectedBranch.value}/forms/${node.id}`, { method: 'PUT', body: JSON.stringify(current) })
      } else {
        await api(`/admin/forms/${node.id}`, { method: 'PUT', body: JSON.stringify({ title: node.title, fields: cloneFields(node.fields) }) })
      }
      savedFormDrafts.value[node.id] = formDraftSnapshot(node)
      fieldSaveState.value[node.id] = 'saved'
      error.value = ''
    } catch (e: any) {
      fieldSaveState.value[node.id] = 'error'
      error.value = e.message || 'Form alanları kaydedilemedi.'
    }
  })
  fieldSaveQueues.set(node.id, queued)
  await queued
  if (fieldSaveQueues.get(node.id) === queued) fieldSaveQueues.delete(node.id)
}
async function saveMetadata(node: Node) { try { await api(`/admin/forms/${node.id}`, { method: 'PUT', body: JSON.stringify({ metadata: node.metadata || {} }) }); success.value = 'Form bilgileri kaydedildi.' } catch (e: any) { error.value = e.message } }
async function changeVersionStatus(node: Node) { const active = node.metadata?.version_status === 'approved'; try { const updated = await api<Node>(`/admin/forms/${node.id}`, { method: 'PUT', body: JSON.stringify({ metadata: node.metadata, active }) }); node.active = updated.active; success.value = `Form durumu güncellendi: ${node.metadata?.version_status === 'approved' ? 'Onaylı' : node.metadata?.version_status === 'archived' ? 'Arşiv' : 'Taslak'} · ${node.active ? 'Aktif' : 'Pasif'}.` } catch (e: any) { error.value = e.message; await loadNodes() } }
async function toggleFormActive(node: Node) { if (node.metadata?.version_status === 'archived') return; const activeState = !node.active; try { const updated = await api<Node>(`/admin/forms/${node.id}`, { method: 'PUT', body: JSON.stringify({ active: activeState }) }); node.active = updated.active; success.value = node.active ? 'Form aktif edildi.' : 'Form pasife alındı.' } catch (e: any) { error.value = e.message; await loadNodes() } }
async function createDraftVersion(node: Node) { try { const draft = await api<Node & { children?: Node[] }>(`/admin/forms/${node.id}/draft-version`, { method: 'POST' }); await loadNodes(); selectedFormId.value = draft.children?.[0]?.id || null; success.value = 'El kitabının taslak sürümü oluşturuldu; şubelere ayrıca dağıtabilirsiniz.' } catch (e: any) { error.value = e.message } }
async function saveFields(node: Node) { await persistFields(node) }
function setQuestionCondition(node: Node, field: Field, event: Event) {
  const id = (event.target as HTMLSelectElement).value
  const fields = effectiveFields(node)
  const fieldIndex = fields.findIndex(item => item.id === field.id)
  const source = fields.slice(0, fieldIndex).find(item => item.id === id && (item.type === 'checkbox' || (item.type === 'select' && (item.options?.length || 0) > 0) || item.type === 'product'))
  const firstOption = source?.type === 'select' ? (source.options?.[0] ?? null) : source?.type === 'checkbox' ? true : null
  field.visible_if = source ? { field_id: id, equals: firstOption } : null
  saveFields(node)
}
function conditionSourceFields(node: Node, field: Field, index: number) {
  const fields = effectiveFields(node)
  return fields.slice(0, index).filter(source => source.id !== field.id && (source.type === 'checkbox' || (source.type === 'select' && (source.options?.length || 0) > 0) || source.type === 'product'))
}
function conditionSource(node: Node, field: Field) { return effectiveFields(node).find(source => source.id === field.visible_if?.field_id) }
function updateQuestionType(node: Node, field: Field) {
  const fields = effectiveFields(node)
  if (field.type === 'end') field.required = false
  if (field.type !== 'checkbox' && field.type !== 'select' && field.type !== 'product') {
    fields.forEach(candidate => { if (candidate.visible_if?.field_id === field.id) candidate.visible_if = null })
  }
  saveFields(node)
}
function updateOptions(node: Node, field: Field, event: Event) {
  field.options = (event.target as HTMLInputElement).value.split(',').map(value => value.trim()).filter(Boolean)
  if (field.options.length === 0) effectiveFields(node).forEach(candidate => { if (candidate.visible_if?.field_id === field.id) candidate.visible_if = null })
  persistFields(node)
}
function updateThreshold(node: Node, field: Field, key: 'warning_min' | 'warning_max' | 'alarm_min' | 'alarm_max', event: Event) {
  const raw = (event.target as HTMLInputElement).value
  field[key] = raw === '' ? null : Number(raw)
  saveFields(node)
}
function addFieldRule(node: Node, field: Field) { field.rules = [...(field.rules || []), { name: '', operator: 'gt', value: '', severity: 'warning', action: '' }]; persistFields(node) }
function updateFieldRule(node: Node, field: Field, rule: FieldRule) { field.rules = field.rules || []; persistFields(node) }
function removeFieldRule(node: Node, field: Field, index: number) { field.rules = (field.rules || []).filter((_, i) => i !== index); persistFields(node) }
function ruleMatches(rule: FieldRule, value: any) { const actual = String(value ?? ''), expected = String(rule.value ?? ''), number = Number(value), target = Number(rule.value); switch (rule.operator) { case 'gt': return actual !== '' && Number.isFinite(number) && Number.isFinite(target) && number > target; case 'gte': return actual !== '' && Number.isFinite(number) && Number.isFinite(target) && number >= target; case 'lt': return actual !== '' && Number.isFinite(number) && Number.isFinite(target) && number < target; case 'lte': return actual !== '' && Number.isFinite(number) && Number.isFinite(target) && number <= target; case 'eq': return actual === expected; case 'neq': return actual !== '' && actual !== expected; case 'contains': return actual.toLocaleLowerCase().includes(expected.toLocaleLowerCase()); case 'not_contains': return actual !== '' && !actual.toLocaleLowerCase().includes(expected.toLocaleLowerCase()); case 'is_empty': return actual.trim() === ''; case 'not_empty': return actual.trim() !== ''; default: return false } }
function isCritical(row: any) { return (row.rules || []).some((rule: FieldRule) => rule.severity === 'critical' && ruleMatches(rule, row.value)) || (row.value !== null && row.value !== '' && Number.isFinite(Number(row.value)) && ((row.alarm_min != null && Number(row.value) < Number(row.alarm_min)) || (row.alarm_max != null && Number(row.value) > Number(row.alarm_max)))) }
function isRisky(row: any) {
  if ((row.rules || []).some((rule: FieldRule) => rule.severity === 'warning' && ruleMatches(rule, row.value))) return true
  if (row.value === null || row.value === '' || typeof row.value === 'boolean') return false
  const value = Number(row.value)
  return Number.isFinite(value) && ((row.warning_min != null && value < Number(row.warning_min)) || (row.warning_max != null && value > Number(row.warning_max)))
}
async function loadReport() { try { report.value = await api(`/reports?date=${reportDate.value}`) } catch (e: any) { error.value = e.message } }
async function loadMonthlyReport() {
  monthlyBusy.value = true
  monthlyReport.value = null
  try {
    const params = new URLSearchParams({ month: reportMonth.value })
    if (reportBranchId.value) params.set('branch_id', String(reportBranchId.value))
    monthlyReport.value = await api(`/reports/monthly?${params.toString()}`)
  } catch (e: any) { error.value = e.message } finally { monthlyBusy.value = false }
}
function selectReportView(view: 'daily' | 'monthly') {
  reportView.value = view
  if (view === 'monthly') void loadMonthlyReport()
  else void loadReport()
}
function reportMonthLabel(value: string) {
  const [yearPart, monthPart] = value.split('-')
  const year = Number(yearPart), month = Number(monthPart)
  if (!Number.isFinite(year) || month < 1 || month > 12) return value
  return formatDate(new Date(year, month - 1, 1), language.value, { month: 'long', year: 'numeric' })
}
function completionChangeText(change: number | null) {
  if (change === null) return t('reports.noPreviousData')
  if (change > 0) return language.value === 'en' ? `Up ${formatNumber(change, language.value)} pts` : `${formatNumber(change, language.value)} puan yükseldi`
  if (change < 0) return language.value === 'en' ? `Down ${formatNumber(Math.abs(change), language.value)} pts` : `${formatNumber(Math.abs(change), language.value)} puan düştü`
  return language.value === 'en' ? 'No change' : 'Değişmedi'
}
function completionChangeClass(change: number | null) { return change === null ? 'is-neutral' : change > 0 ? 'is-up' : change < 0 ? 'is-down' : 'is-neutral' }
async function uploadDocument() {
  if (!upload.value) return
  const data = new FormData(); data.set('title', uploadTitle.value || upload.value.name); data.set('file', upload.value)
  try { await api('/admin/documents', { method: 'POST', body: data }); upload.value = null; uploadTitle.value = ''; await loadDocuments(); success.value = 'Dosya kütüphaneye eklendi.' } catch (e: any) { error.value = e.message }
}
async function getDocument(doc: any) { try { await download(`/documents/${doc.id}/download`, doc.original_name) } catch (e: any) { error.value = e.message } }
async function loadProducts() { products.value = await api<Product[]>('/admin/products') }
async function loadMeasurementMethods() { measurementMethods.value = await api<MeasurementMethod[]>('/admin/measurement-methods') }
function toggleFieldMeasurementMethod(node: Node, field: Field, id: number, event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  const current = field.measurement_method_ids || []
  field.measurement_method_ids = checked ? [...new Set([...current, id])] : current.filter(methodId => methodId !== id)
  void saveFields(node)
}
function startMeasurementMethodEdit(method: MeasurementMethod) { editingMeasurementMethodId.value = method.id; measurementMethodDraft.value.name = method.name }
function cancelMeasurementMethodEdit() { editingMeasurementMethodId.value = null; measurementMethodDraft.value.name = '' }
async function saveMeasurementMethod() {
  const name = measurementMethodDraft.value.name.trim()
  if (!name) return
  try {
    if (editingMeasurementMethodId.value) await api(`/admin/measurement-methods/${editingMeasurementMethodId.value}`, { method: 'PUT', body: JSON.stringify({ name }) })
    else await api('/admin/measurement-methods', { method: 'POST', body: JSON.stringify({ name }) })
    cancelMeasurementMethodEdit(); await loadMeasurementMethods(); success.value = 'Ölçüm şekli kaydedildi.'
  } catch (e: any) { error.value = e.message }
}
async function toggleMeasurementMethod(method: MeasurementMethod) {
  try { await api(`/admin/measurement-methods/${method.id}`, { method: 'PUT', body: JSON.stringify({ active: !method.active }) }); await loadMeasurementMethods(); success.value = method.active ? 'Ölçüm şekli pasife alındı; yeni cevaplarda seçilemez.' : 'Ölçüm şekli aktifleştirildi.' }
  catch (e: any) { error.value = e.message }
}
function startProductEdit(product: Product) { editingProductId.value = product.id; productDraft.value = { name: product.name, category: product.category || '' } }
function cancelProductEdit() { editingProductId.value = null; productDraft.value = { name: '', category: '' } }
async function saveProduct() {
  const payload = { name: productDraft.value.name.trim(), category: productDraft.value.category.trim() || null }
  if (!payload.name) return
  try {
    if (editingProductId.value) await api(`/admin/products/${editingProductId.value}`, { method: 'PUT', body: JSON.stringify(payload) })
    else await api('/admin/products', { method: 'POST', body: JSON.stringify(payload) })
    cancelProductEdit(); await loadProducts(); success.value = 'Ürün kaydedildi.'
  } catch (e: any) { error.value = e.message }
}
async function toggleProduct(product: Product) {
  try { await api(`/admin/products/${product.id}`, { method: 'PUT', body: JSON.stringify({ active: !product.active }) }); await loadProducts(); success.value = product.active ? 'Ürün pasife alındı; formlarda seçilemez.' : 'Ürün aktifleştirildi ve formlarda seçilebilir.' }
  catch (e: any) { error.value = e.message }
}
async function deleteProduct(product: Product) {
  if (!window.confirm(`“${product.name}” ürününü silmek istiyor musunuz? Eski form cevapları raporlarda korunur.`)) return
  try { await api(`/admin/products/${product.id}`, { method: 'DELETE' }); await loadProducts(); success.value = 'Ürün silindi.' }
  catch (e: any) { error.value = e.message }
}
async function exportReport() { try { const params = new URLSearchParams({ date: reportDate.value, shift: reportShift.value }); if (reportBranchId.value) params.set('branch_id', String(reportBranchId.value)); await download(`/reports/pdf?${params.toString()}`, `safecheck-gunluk-rapor-${reportDate.value}-${reportShift.value === '1. Vardiya' ? 'vardiya-1' : 'vardiya-2'}.pdf`) } catch (e: any) { error.value = e.message } }
function answerText(value: unknown) { if (value === null || value === undefined || value === '') return 'Cevap yok'; if (typeof value === 'boolean') return value ? 'Evet' : 'Hayır'; if (Array.isArray(value)) return value.map(String).join(', '); return String(value) }
const editingUser = ref<any>(null)
function editUser(person: any) { editingUser.value = { id: person.id, name: person.name, email: person.email, role: person.role, active: !!person.active, branch_ids: [...(person.branch_ids || [])], notify_missing_forms: !!person.notify_missing_forms, password: '' } }
async function saveUser() { if (!editingUser.value) return; try { await api(`/admin/users/${editingUser.value.id}`, { method: 'PUT', body: JSON.stringify(editingUser.value) }); editingUser.value = null; await loadUsers(); success.value = 'Kullanıcı güncellendi.' } catch (e: any) { error.value = e.message } }
async function deleteUser(person: any) { if (!window.confirm(`“${person.name}” kullanıcısı silinsin mi?`)) return; try { await api(`/admin/users/${person.id}`, { method: 'DELETE' }); await loadUsers(); success.value = 'Kullanıcı silindi.' } catch (e: any) { error.value = e.message } }
async function createUser() { try { await api('/admin/users', { method: 'POST', body: JSON.stringify(newUser.value) }); success.value = 'Kullanıcı oluşturuldu.'; await loadUsers(); newUser.value = { name: '', email: '', password: '', role: 'branch_user', branch_ids: [], notify_missing_forms: true } } catch (e: any) { error.value = e.message } }
function visit(section: string) { active.value = section === 'forms' ? 'forms_advanced' : section; clearMessages(); if (section === 'forms' || section === 'forms_advanced') { treeView.value = 'branches'; loadNodes(); loadProducts(); loadMeasurementMethods() }; if (section === 'products') loadProducts(); if (section === 'measurement-methods') loadMeasurementMethods(); if (section === 'library') loadDocuments(); if (section === 'reports') reportView.value === 'monthly' ? loadMonthlyReport() : loadReport(); if (section === 'team') loadUsers() }
onMounted(() => load())
</script>

<template>
  <main v-if="!tokenReady" class="login-screen">
    <section class="login-card"><LocaleSwitcher :language="language" @change="setLanguage" /><img class="brand-logo brand-logo--login" src="/safecheck-logo.png" alt="SafeCheck"><p class="eyebrow">SAFECHECK · {{ t('auth.eyebrow') }}</p><h1>{{ t('auth.headline') }}<br><em>{{ t('auth.headlineEmphasis') }}</em></h1><p class="muted">{{ t('auth.intro') }}</p>
      <form class="login-form" @submit.prevent="signIn"><label>{{ t('auth.email') }}<input v-model="login.email" type="email" autocomplete="username" placeholder="name@company.com" required></label><label>{{ t('auth.password') }}<input v-model="login.password" type="password" autocomplete="current-password" required></label><p v-if="error" class="notice error">{{ error }}</p><button class="primary wide" :disabled="busy">{{ busy ? t('auth.signingIn') : t('auth.signIn') }} <span>→</span></button></form>
      <small class="muted">{{ t('auth.secureAccess') }}</small>
    </section><aside class="login-art"><span class="art-stamp">{{ t('auth.everyBranch') }}</span><div><p>{{ t('auth.everyBranch') }}</p><h2>{{ t('auth.standard') }}<br><em>{{ t('auth.clearView') }}</em></h2><span>{{ t('auth.featureLine') }}</span></div></aside>
  </main>

  <div v-else class="app-shell">
    <aside class="sidebar"><a class="brand" href="#" @click.prevent="visit('overview')"><span class="brand-logo-symbol" role="img" aria-label="SafeCheck"></span><span class="brand-name"><b>SafeCheck</b><small>{{ t('common.adminPanel') }}</small></span></a><div class="workspace-label">{{ t('common.workspace') }}</div><nav><button v-for="item in sections" :key="item.id" :class="['nav-link', { selected: active === item.id || (item.id === 'forms' && active === 'forms_advanced') }]" @click="visit(item.id)"><span class="nav-icon">{{ item.icon }}</span>{{ item.name }}<span v-if="item.id === 'reports'" class="nav-dot"></span></button></nav><div class="sidebar-bottom"><LocaleSwitcher :language="language" compact @change="setLanguage" /><div class="system-status"><i></i><span>{{ t('common.systemReady') }}<small>{{ t('common.lastSync') }}</small></span></div><button class="profile" @click="logout"><span class="avatar">{{ (user?.name || 'T')[0] }}</span><span><b>{{ user?.name || t('users.admin') }}</b><small>{{ user?.role === 'admin' || user?.role === 'super_admin' ? t('users.admin') : user?.role === 'branch_admin' ? t('users.branchAdmin') : t('users.branchUser') }}</small></span><span class="exit">↗</span></button></div></aside>
    <section class="workspace"><header class="topbar"><div><span class="breadcrumb">SAFECHECK <i>/</i></span><strong>{{ title }}</strong></div><div class="top-actions"><span class="today">{{ formatDate(new Date(), language, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) }}</span><button class="icon-button" :aria-label="t('common.refresh')" @click="load">↻</button><span class="avatar small">{{ (user?.name || 'T')[0] }}</span></div></header>
      <div class="content"><div v-if="error" class="notice error"><span>!</span>{{ error }}<button @click="error = ''">×</button></div><div v-if="success" class="notice success"><span>✓</span>{{ success }}<button @click="success = ''">×</button></div>

        <template v-if="active === 'overview'"><div class="page-heading"><div><p class="eyebrow">{{ t('dashboard.eyebrow') }}</p><h1>{{ t('dashboard.greeting') }} {{ user?.name?.split(' ')[0] || t('dashboard.team') }}.</h1><p class="muted">{{ t('dashboard.intro') }}</p></div><button class="primary" @click="visit('reports')">{{ t('dashboard.openDailyReport') }} <span>→</span></button></div><div class="stats-grid"><article class="stat-card"><div class="stat-top"><span>{{ t('dashboard.activeBranches') }}</span><span class="stat-icon sage">⌖</span></div><strong>{{ branches.length }}</strong><small>{{ t('dashboard.branchScope') }}</small></article><article class="stat-card"><div class="stat-top"><span>{{ t('dashboard.definedForms') }}</span><span class="stat-icon amber">☷</span></div><strong>{{ allForms.length || '—' }}</strong><small>{{ t('dashboard.managedTemplates') }}</small></article><article class="stat-card"><div class="stat-top"><span>{{ t('dashboard.trainingResources') }}</span><span class="stat-icon blue">▤</span></div><strong>{{ documents.length || '—' }}</strong><small>{{ t('dashboard.availableDocuments') }}</small></article></div><div class="dashboard-grid"><section class="panel branch-panel"><div class="panel-head"><div><p class="eyebrow">{{ t('dashboard.branchNetwork') }}</p><h2>{{ t('dashboard.yourBranches') }}</h2></div><button class="text-button" @click="visit('branches')">{{ t('dashboard.viewAllBranches') }} <span>→</span></button></div><div v-if="branches.length" class="branch-list"><div v-for="(branch, i) in branches.slice(0, 5)" :key="branch.id" class="branch-row"><span class="branch-number">{{ String(i + 1).padStart(2, '0') }}</span><div class="branch-avatar">{{ branch.name.slice(0, 1) }}</div><div class="branch-copy"><b>{{ branch.name }}</b><small>{{ branch.timezone.replaceAll('_', ' ') }}</small></div><span class="live-pill"><i></i> {{ t('common.active') }}</span></div></div><div v-else class="empty-state">{{ t('dashboard.addFirstBranch') }}<button class="text-button" @click="visit('branches')">{{ t('dashboard.addBranch') }} →</button></div></section><section class="panel focus-panel"><span class="focus-kicker">{{ t('dashboard.focusToday') }}</span><div class="focus-symbol">✳</div><h2>{{ t('dashboard.everyForm') }}<br>{{ t('dashboard.protectsStandard') }}</h2><p>{{ t('dashboard.focusDescription') }}</p><button class="light-button" @click="visit('forms')">{{ t('dashboard.editFormFlow') }} <span>→</span></button></section></div><section class="panel shift-overview"><div class="panel-head"><div><p class="eyebrow">{{ t('dashboard.shiftTracking') }}</p><h2>{{ t('dashboard.requiredFormStatus') }}</h2><p class="muted">{{ t('dashboard.shiftHint') }}</p></div><select v-model="reportShift" :aria-label="t('dashboard.selectShift')"><option value="1. Vardiya">{{ t('common.shiftOne') }}</option><option value="2. Vardiya">{{ t('common.shiftTwo') }}</option></select></div><div class="shift-cards"><button v-for="item in overviewShiftBranches" :key="item.id" class="shift-card" @click="openShiftReport(item.id)"><span class="shift-donut" :style="{ background: `conic-gradient(#c18a1d ${item.total ? item.done / item.total * 100 : 0}%, #e9e2d4 0)` }"><span>{{ item.done }}/{{ item.total }}</span></span><span><b>{{ item.name }}</b><small>{{ item.done }} {{ t('dashboard.completed') }} · {{ item.total - item.done }} {{ t('dashboard.missing') }}</small><small v-if="!item.total">{{ t('dashboard.noRequiredForms') }}</small></span><span>›</span></button><p v-if="!overviewShiftBranches.length" class="muted">{{ t('dashboard.noActiveBranches') }}</p></div></section></template>

        <template v-else-if="active === 'branches'">
          <div class="page-heading"><div><p class="eyebrow">{{ t('branches.eyebrow') }}</p><h1>{{ t('branches.title') }}</h1><p class="muted">{{ t('branches.description') }}</p></div></div>
          <div class="split-layout">
            <section class="panel">
              <div class="panel-head"><div><p class="eyebrow">{{ t('branches.branchList') }}</p><h2>{{ allBranches.length }} {{ t('branches.record') }}</h2></div></div>
              <div v-if="allBranches.length" class="branch-list">
                <div v-for="branch in allBranches" :key="branch.id" :class="['branch-row branch-admin-row', { 'is-editing': branchEdit?.id === branch.id }]">
                  <span class="branch-number">{{ String(branch.id).padStart(2, '0') }}</span><div class="branch-avatar">{{ branch.name.slice(0, 1) }}</div>
                  <div v-if="branchEdit?.id === branch.id" class="branch-editor">
                    <div class="branch-editor__header"><div><h3>{{ t('branches.branchInfo') }}</h3><p>{{ t('branches.locationHours') }}</p></div><span class="branch-editor__badge">{{ t('branches.editing') }}</span></div>
                    <div class="branch-editor__details"><label>{{ t('branches.name') }}<input v-model="branchEdit.name" required></label><label>{{ t('branches.country') }}<select v-model="branchEdit.country_code"><option value="TR">{{ t('branches.turkey') }}</option><option value="OM">{{ t('branches.oman') }}</option><option value="SA">{{ t('branches.saudiArabia') }}</option><option value="QA">{{ t('branches.qatar') }}</option><option value="AE">{{ t('branches.uae') }}</option><option value="AZ">{{ t('branches.azerbaijan') }}</option></select></label><label>{{ t('branches.branchType') }}<select v-model="branchEdit.branch_type" ><option value="domestic">{{ t('branches.turkeyBranch') }}</option><option value="international">{{ t('branches.internationalBranch') }}</option></select></label><label>{{ t('branches.timezone') }}<select v-model="branchEdit.timezone"><option>Europe/Istanbul</option><option>Asia/Muscat</option><option>Asia/Riyadh</option><option>Asia/Dubai</option><option>Asia/Baku</option></select></label></div>
                    <section v-if="branchEdit.shift_schedule" class="branch-shifts"><div class="branch-shifts__heading"><h4>{{ t('branches.shiftHours') }}</h4><p>{{ t('branches.shiftTimezoneHint') }}</p></div><div class="branch-shifts__grid"><div v-for="(shift, index) in ['1. Vardiya', '2. Vardiya']" :key="shift" class="branch-shift"><div class="branch-shift__title"><span>{{ String(index + 1).padStart(2, '0') }}</span><b>{{ shiftLabel(shift) }}</b></div><div class="branch-shift__times"><label>{{ t('branches.start') }}<input v-model="branchEdit.shift_schedule[shift]!.start" type="time" required></label><span aria-hidden="true">→</span><label>{{ t('branches.end') }}<input v-model="branchEdit.shift_schedule[shift]!.end" type="time" required></label></div></div></div></section>
                    <div class="branch-editor__actions"><button class="outline-button" type="button" @click="cancelBranchEdit">{{ t('common.cancel') }}</button><button class="primary" type="button" @click="saveBranchEdit">{{ t('branches.saveChanges') }}</button></div>
                  </div>
                  <template v-else>
                    <div class="branch-copy"><b>{{ branch.name }}</b><small>{{ branch.country_code || t('branches.countryMissing') }} · {{ branch.timezone }}</small></div>
                    <span :class="['status-label', branch.active ? 'done' : 'pending']">{{ branch.active ? t('common.active') : t('common.inactive') }}</span>
                    <div class="branch-actions"><button v-if="branch.active" class="outline-button" @click="selectedBranch = branch.id; loadAssignments(); visit('forms')">{{ t('branches.forms') }}</button><button class="outline-button" @click="editBranch(branch)">{{ t('common.edit') }}</button><button class="outline-button" @click="toggleBranchActive(branch)">{{ branch.active ? t('branches.deactivate') : t('branches.activate') }}</button><button class="outline-button danger-button" @click="removeBranch(branch)">{{ t('branches.remove') }}</button></div>
                  </template>

                </div>
              </div>
              <div v-else class="empty-state">{{ t('branches.empty') }}</div>
            </section>
            <form class="panel form-panel" @submit.prevent="createBranch"><p class="eyebrow">{{ t('branches.newLocation') }}</p><h2>{{ t('branches.add') }}</h2><label>{{ t('branches.name') }}<input v-model="branchDraft.name" required placeholder="Örn. HuQQabaz Ataşehir"></label><label>{{ t('branches.country') }}<select v-model="branchDraft.country_code"><option value="TR">{{ t('branches.turkey') }}</option><option value="OM">{{ t('branches.oman') }}</option><option value="SA">{{ t('branches.saudiArabia') }}</option><option value="QA">{{ t('branches.qatar') }}</option><option value="AE">{{ t('branches.uae') }}</option><option value="AZ">{{ t('branches.azerbaijan') }}</option></select></label><label>{{ t('branches.branchType') }}<select v-model="branchDraft.branch_type" ><option value="domestic">{{ t('branches.turkeyBranch') }}</option><option value="international">{{ t('branches.internationalBranch') }}</option></select></label><label>{{ t('branches.timezone') }}<select v-model="branchDraft.timezone"><option>Europe/Istanbul</option><option>Asia/Muscat</option><option>Asia/Riyadh</option><option>Asia/Dubai</option><option>Asia/Baku</option></select></label><button class="primary wide">{{ t('branches.saveBranch') }} <span>→</span></button></form>
          </div>
        </template>

        <template v-else-if="active === 'forms_advanced'"><div class="page-heading"><div><p class="eyebrow">{{ t('forms.designerEyebrow') }}</p><h1>{{ t('forms.designerTitle') }}</h1><p class="muted">{{ t('forms.designerDescription') }}</p></div><div class="folder-header-actions"><button v-if="selectedBranch" class="outline-button" type="button" @click="showBranchCategoryManager = true">{{ t('forms.manageCategories') }} <span class="folder-manager-count">{{ branchCategories.length }}</span></button><template v-if="user?.role !== 'branch_admin'"><button class="outline-button" type="button" @click="openFolderCreate">＋ {{ t('forms.folderCreate') }}</button><button class="outline-button" type="button" @click="showFolderManager = true">{{ t('forms.manageFolders') }} <span class="folder-manager-count">{{ allFolders.length }}</span></button><button v-if="treeView === 'library'" class="primary" type="button" @click="showCreate = true">＋ {{ t('forms.libraryAdd') }}</button></template></div></div><div class="builder-guide"><span class="builder-guide-icon">⌖</span><div><b>{{ t('forms.sectionTitle') }}</b><p>{{ t('forms.sectionDescription') }}</p></div><span class="builder-guide-step">ŞUBE → KATEGORİ → FORM → SORU</span></div><div class="builder-grid"><section class="panel tree-panel" @dragover.prevent @drop="treeView === 'library' && dropNode(null, $event)"><div class="panel-head"><div><p class="eyebrow">{{ treeView === 'branches' ? t('forms.branchPlan') : t('forms.formLibrary') }}</p><h2>{{ treeView === 'branches' ? 'Şubeler' : 'Formlar' }}</h2></div><div class="tree-tools"><input v-if="showArchive" v-model="archiveSearch" placeholder="Arşivde ara" aria-label="Arşiv sürümlerinde ara"><button v-if="treeView === 'library'" class="outline-button" @click="showArchive = !showArchive">{{ showArchive ? 'Güncel sürümleri göster' : `Arşiv sürümleri (${archivedCount})` }}</button></div></div><div v-if="!nodes.length" class="empty-state">Henüz form yok. Bir klasör veya form ekleyin.</div><div v-if="treeView === 'branches' && !branches.length" class="empty-state">Henüz aktif şube yok. Önce Şubeler ekranından yeni bir şube oluşturun.</div><div v-if="treeView === 'branches' && branches.length" class="tree-section-label">ŞUBELER <span>{{ branches.length }}</span></div><template v-if="treeView === 'branches'"><div v-for="branch in branches" :key="`branch-${branch.id}`" class="tree-group branch-tree-group"><div :class="['tree-node branch-tree-node', { selected: selectedBranch === branch.id }]"><span class="tree-icon branch">⌖</span><button class="branch-tree-title" type="button" @click="toggleBranchNode(branch)">{{ branch.name }}</button><span v-if="expandedBranchId === branch.id" class="node-meta">{{ assignedForms.length }} form</span><button class="tree-chevron" type="button" :aria-label="`${expandedBranchId === branch.id ? 'Şubeyi kapat' : 'Şubeyi aç'}: ${branch.name}`" :aria-expanded="expandedBranchId === branch.id" @click="toggleBranchNode(branch)">{{ expandedBranchId === branch.id ? '⌄' : '›' }}</button></div><div v-if="expandedBranchId === branch.id" class="tree-children branch-tree-children"><div class="branch-plan-actions"><button class="branch-assign-button" type="button" @click="beginBranchFormCreate(branch)">＋ Bu şubeye form ve kategori ekle</button><button v-if="assignedForms.length" class="outline-button branch-copy-button" type="button" @click="beginBranchCopy(branch)">Şubeyi kopyala</button></div><section v-for="group in assignedFormGroups" :key="group.id ?? 'uncategorized'" class="branch-category-group"><div class="branch-category-title" @dragover.prevent @drop.stop="moveBranchFormToCategory(group.title, $event)" title="Formu bu kategoriye taşımak için bırakın"><span class="tree-icon folder">▰</span><b>{{ group.title }}</b><small>{{ group.forms.length }} form{{ group.forms.length === 1 ? '' : 'lar' }}<span v-if="!group.active"> · Pasif</span></small></div><div v-for="form in group.forms" :key="form.id" class="branch-form-entry"><button :class="['tree-node child-node branch-form-node', { selected: selectedFormId === form.id }]" type="button" draggable="true" @dragstart="beginBranchFormDrag(form, $event)" @dragover.prevent @drop.stop="moveBranchFormToCategory(group.title, $event)" @click="selectedFormId = form.id"><span class="branch-drag-handle" aria-hidden="true">⠿</span><span class="tree-icon form">☷</span><span class="branch-form-title">{{ effectiveTitle(form) }}</span><span :class="['form-activation-pill', form.active ? 'is-active' : 'is-inactive']">{{ form.active ? 'Aktif' : 'Pasif' }}</span><span :class="['form-status-pill', form.metadata?.version_status || 'draft']">{{ form.metadata?.version_status === 'approved' ? 'Onaylı' : form.metadata?.version_status === 'archived' ? 'Arşiv' : 'Taslak' }}</span><span class="node-meta">{{ effectiveFields(form).length }} soru</span></button><button class="tree-action-copy" type="button" :aria-label="`${effectiveTitle(form)} formunu kopyala`" @click="beginSingleFormCopy(form)">Kopyala</button><button v-if="user?.role !== 'branch_admin' || !form.metadata?.branch_scoped" class="tree-action-delete" type="button" @click="deleteDesignerForm(form)">{{ form.metadata?.branch_scoped ? 'Sil' : 'Şubeden kaldır' }}</button></div></section><div v-if="!assignedForms.length" class="branch-tree-empty">Bu şubede henüz form yok. “Bu şubeye form ve kategori ekle” ile başlayın.</div></div></div></template><div v-if="treeView === 'library'" class="library-tree-content"><div class="assignment-bar panel"><div><p class="eyebrow">MERKEZ FORM KİTAPLIĞI</p><b>Ortak şablonlar ve kategoriler</b><small>Şubedeki içerikleri görmek veya yeni form eklemek için “Şube içerikleri” sekmesine geçin. Bu kitaplıktaki mevcut formlar ve cevap geçmişi korunur.</small></div></div><div v-if="!nodes.length" class="empty-state">Henüz form yok. Bir klasör veya form ekleyin.</div><div v-for="node in roots" :key="node.id" class="tree-group"><div :class="['tree-node', { selected: node.type === 'form' && selectedFormId === node.id }]" draggable="true" @click="node.type === 'form' && (selectedFormId = node.id)" @dragstart="dragStart(node, $event)" @dragover.prevent @drop.stop="dropNode(node, $event)"><span class="drag-handle">⠿</span><span :class="['tree-icon', node.type]">{{ node.type === 'folder' ? '▰' : '☷' }}</span><input :value="node.parent_id ? `${nodes.find(parent => parent.id === node.parent_id)?.title || ''} / ${effectiveTitle(node)}` : effectiveTitle(node)" @change="updateNodeTitle(node, $event)"><span v-if="node.type === 'folder'" class="node-meta">{{ nodes.filter(n => n.parent_id === node.id).length }} öğe</span><span v-else class="node-meta">{{ effectiveFields(node).length }} alan</span><span v-if="node.type === 'form'" :class="['form-activation-pill', node.active ? 'is-active' : 'is-inactive']">{{ node.active ? 'Aktif' : 'Pasif' }}</span><span :class="['form-status-pill', node.metadata?.version_status || 'draft']">{{ node.metadata?.version_status === 'approved' ? 'Onaylı' : node.metadata?.version_status === 'archived' ? 'Arşiv' : 'Taslak' }}</span><button v-if="node.type === 'folder'" class="tree-action-delete" type="button" :aria-label="`${effectiveTitle(node)} klasörünü sil`" @click.stop="deleteQuickFolder(node)">{{ t('common.delete') }}</button><button v-else class="tree-action-delete" type="button" :aria-label="`${effectiveTitle(node)} formunu sil`" @click.stop="deleteDesignerForm(node)">{{ t('common.delete') }}</button><button v-if="node.type === 'folder'" class="tree-chevron" type="button" :aria-label="`${collapsedFolders.includes(node.id) ? 'Klasörü aç' : 'Klasörü kapat'}: ${effectiveTitle(node)}`" :aria-expanded="!collapsedFolders.includes(node.id)" @click.stop="toggleFolder(node.id)">{{ collapsedFolders.includes(node.id) ? '›' : '⌄' }}</button></div><div v-if="node.type === 'folder' && !collapsedFolders.includes(node.id)" class="tree-children" @dragover.prevent @drop.stop="dropNode(node, $event)"><template v-for="child in childNodes(node.id)" :key="child.id"><div :class="['tree-node child-node', { selected: selectedFormId === child.id }]" draggable="true" @click="selectedFormId = child.id" @dragstart="dragStart(child, $event)" @dragover.prevent @drop.stop="dropNode(child, $event)"><span class="drag-handle">⠿</span><span class="tree-icon form">☷</span><input :value="effectiveTitle(child)" @change="updateNodeTitle(child, $event)"><span class="node-meta">{{ effectiveFields(child).length }} soru</span><span :class="['form-activation-pill', child.active ? 'is-active' : 'is-inactive']">{{ child.active ? 'Aktif' : 'Pasif' }}</span><span :class="['form-status-pill', child.metadata?.version_status || 'draft']">{{ child.metadata?.version_status === 'approved' ? 'Onaylı' : child.metadata?.version_status === 'archived' ? 'Arşiv' : 'Taslak' }}</span><button class="tree-action-delete" type="button" :aria-label="`${effectiveTitle(child)} ${child.type === 'folder' ? 'klasörünü' : 'formunu'} sil`" @click.stop="child.type === 'folder' ? deleteQuickFolder(child) : deleteDesignerForm(child)">{{ t('common.delete') }}</button></div></template></div></div></div></section><section class="panel field-panel"><div class="panel-head"><div><p class="eyebrow">SEÇİLİ FORMUN İÇERİĞİ</p><h2>{{ t('forms.tabletQuestions') }}</h2></div></div><p class="helper-copy">{{ selectedBranch ? `Bu form ${branches.find(branch => branch.id === selectedBranch)?.name || 'seçili şube'} için düzenleniyor. Şube özelindeki değişiklikler diğer şubelerin formunu etkilemez.` : 'Merkez form kitaplığındaki ortak şablonu düzenliyorsunuz. Sorular ve cevap türleri bu formu kullanan şubelere yansır.' }}</p><div class="question-purpose"><span>?</span><p><b>{{ t('forms.questionHelpTitle') }}</b> Forma yeni bir kontrol maddesi ekler. Şube çalışanı tablette bu maddeyi yanıtlar; cevap türünü ve zorunlu olup olmadığını burada belirlersiniz.</p></div><div v-for="node in editableForms" :key="node.id" class="form-editor"><div class="editor-title"><span class="tree-icon form">☷</span><input class="editor-form-name" :value="effectiveTitle(node)" :disabled="node.metadata?.version_status === 'archived'" aria-label="Form adı" maxlength="160" @change="updateNodeTitle(node, $event)"><span :class="['form-status-pill', node.metadata?.version_status || 'draft']">{{ node.metadata?.version_status === 'approved' ? 'Onaylı' : node.metadata?.version_status === 'archived' ? 'Arşiv' : 'Taslak' }}</span><button v-if="selectedBranch && allBranches.find(item => item.id === selectedBranch)?.branch_type === 'international'" class="outline-button" type="button" :disabled="translationBusy" @click="hasEnglishTranslation(node) ? openTranslation(node) : translateForm(node)">{{ translationBusy ? 'Çevriliyor…' : hasEnglishTranslation(node) ? 'İngilizceyi düzenle' : 'Soruları çevir' }}</button><button v-if="user?.role !== 'branch_admin' && (!selectedBranch || node.metadata?.branch_scoped)" class="form-activation-pill activation-toggle" :class="node.active ? 'is-active' : 'is-inactive'" type="button" :disabled="node.metadata?.version_status === 'archived'" :aria-pressed="node.active" @click="toggleFormActive(node)">{{ node.active ? 'Aktif' : 'Pasif' }}</button><span class="question-count-pill">{{ effectiveFields(node).length }} soru</span><button v-if="!selectedBranch && node.metadata?.version_status === 'approved'" class="outline-button" @click="createDraftVersion(node)">Taslak sürüm oluştur</button></div><section v-if="user?.role !== 'branch_admin'" :class="['designer-form-mode', { 'is-optional': (formModeDrafts[node.id] || node.metadata?.form_mode || 'required') === 'optional' }]"><div class="designer-form-mode__heading"><span class="designer-form-mode__icon">{{ (formModeDrafts[node.id] || node.metadata?.form_mode || 'required') === 'optional' ? '○' : '✓' }}</span><div><b>Form kullanımı</b><small>{{ t('forms.formModeHint') }}</small></div><span class="designer-form-mode__badge">{{ (formModeDrafts[node.id] || node.metadata?.form_mode || 'required') === 'optional' ? 'SERBEST' : 'ZORUNLU' }}</span></div><div class="designer-form-mode__controls"><label><span>{{ t('forms.shiftApplication') }}</span><select :value="formModeDrafts[node.id] || node.metadata?.form_mode || 'required'" :disabled="node.metadata?.version_status === 'archived'" @change="setFormModeDraft(node, $event)"><option value="required">{{ t('forms.requiredMode') }}</option><option value="optional">{{ t('forms.optionalMode') }}</option></select></label><p>{{ (formModeDrafts[node.id] || node.metadata?.form_mode || 'required') === 'optional' ? t('forms.formSavedHint') : t('forms.formRequiredHint') }}</p><button class="primary" type="button" :disabled="node.metadata?.version_status === 'archived' || (formModeDrafts[node.id] || node.metadata?.form_mode || 'required') === (node.metadata?.form_mode || 'required')" @click="saveFormMode(node)">{{ t('forms.formUsageSaved') }} <span>→</span></button></div></section><div class="excel-tools"><div><b>{{ t('forms.excelEditing') }}</b><small>{{ canEditQuestions(node) ? "Şablonu indirip doldurun; yüklediğinizde sorular bu forma aktarılır." : "Bu form yayınlanmış. Düzenleme ve Excel aktarımı kullanılabilir." }}</small></div><div class="excel-actions"><button class="outline-button" type="button" @click="downloadFormTemplate(node)">↓ {{ t('forms.downloadTemplate') }}</button><label v-if="canEditQuestions(node)" class="outline-button excel-upload">↑ Excel yükle<input type="file" accept=".xlsx" @change="importFormExcel(node, $event)"></label><button v-else class="outline-button excel-upload-disabled" type="button" disabled>↑ {{ t('forms.uploadDraftExcel') }}</button></div></div><div v-if="node.metadata?.version_status === 'archived'" class="source-note source-note--readonly">{{ node.metadata?.version_status === 'archived' ? 'Arşiv sürümleri salt okunurdur.' : 'Yayınlanmış form düzenlenebilir; değişiklikler şube tabletlerine uygulanır.' }}</div><div v-else-if="node.metadata?.version_status === 'draft'" class="source-note source-note--visibility">{{ node.active ? 'Aktif işaretli, ancak Taslak olduğu için tablette görünmez.' : 'Pasif ve Taslak durumda olduğu için tablette görünmez.' }} Tablet yayını için geçerlilik başlangıcını belirleyip durumu “Onaylı” yapın.</div><div v-if="node.metadata?.version_status === 'approved' && !node.active" class="source-note source-note--visibility">Form pasif durumda; tekrar aktifleştirilene kadar tablette görünmez.</div><div v-if="user?.role !== 'branch_admin' && (!selectedBranch || node.metadata?.branch_scoped)" class="metadata-editor"><label v-if="!selectedBranch">Kategori<input v-model="node.metadata.category" placeholder="Örn. GENEL" @blur="saveMetadata(node)"></label><label v-if="!selectedBranch">Tablet grubu<input v-model="node.metadata.tablet_group" placeholder="Örn. Aylıktan yıllığa" @blur="saveMetadata(node)"></label><label v-if="!selectedBranch">Tekrar sıklığı<input v-model="node.metadata.frequency" placeholder="Günlük / Spontane" @blur="saveMetadata(node)"></label><label v-if="!selectedBranch">Alan / tesis kapsamı<input v-model="node.metadata.area_scope" placeholder="Formun geçerli olduğu alan" @blur="saveMetadata(node)"></label><label v-if="!selectedBranch">Vardiyalar<input :value="(node.metadata.shifts || []).join(', ')" placeholder="1. Vardiya, 2. Vardiya" @change="node.metadata.shifts = ($event.target as HTMLInputElement).value.split(',').map(value => value.trim()).filter(Boolean); saveMetadata(node)"></label><label>Sürüm<input v-model="node.metadata.version" placeholder="Örn. S1 v162" @blur="saveMetadata(node)"></label><label>Geçerlilik başlangıcı<input v-model="node.metadata.valid_from" type="date" @change="saveMetadata(node)"></label><label>Durum<select v-model="node.metadata.version_status" @change="changeVersionStatus(node)"><option value="draft">Taslak</option><option value="approved">Onaylı</option><option value="archived">Arşiv</option></select></label><label class="metadata-wide">Açıklama<textarea v-model="node.metadata.description" rows="2" @blur="saveMetadata(node)"></textarea></label></div><fieldset v-if="selectedBranch" class="branch-shift-picker branch-shift-picker--editor"><legend>Bu şubenin vardiyaları</legend><label v-for="shift in ['1. Vardiya', '2. Vardiya']" :key="shift"><input type="checkbox" :checked="branchOverrides[node.id]?.shifts?.includes(shift) ?? true" @change="updateAssignedShift(node, shift, $event)"><span>{{ shiftLabel(shift) }}</span></label></fieldset><div v-if="node.metadata.source_outline?.length" class="source-outline"><div class="source-outline-head"><div><p class="eyebrow">KAYNAK AKIŞ NOTLARI</p><p>Bunlar kaynak belgeden çıkarılan başlık, yönerge ve seçeneklerdir; her satır doğrudan soru olmayabilir. Soru yapmak istediğiniz satırı ekleyin, ardından cevap türünü ve zorunluluğunu seçin.</p></div></div><div v-for="(prompt, promptIndex) in node.metadata.source_outline" :key="`${node.id}-source-${promptIndex}`" class="source-prompt"><span>{{ prompt }}</span><button v-if="canEditQuestions(node)" class="outline-button" type="button" @click="addSourceQuestion(node, prompt)">＋ Sorulara ekle</button></div></div><div v-if="!effectiveFields(node).length" class="question-empty"><span>＋</span><b>Bu formda henüz soru yok</b><p>{{ t('forms.emptyQuestionHint') }}</p></div><div v-for="(field, index) in effectiveFields(node)" :key="field.id" class="question-editor">
              <div class="question-editor-heading"><span class="question-number">{{ String(index + 1).padStart(2, '0') }}</span><b>Soru {{ String(index + 1).padStart(2, '0') }}</b><div class="question-order-actions"><button type="button" class="question-order-button" :disabled="!canEditQuestions(node) || Number(index) === 0" :aria-label="`Soruyu yukarı taşı: ${field.label}`" @click="moveField(node, Number(index), -1)">↑</button><button type="button" class="question-order-button" :disabled="!canEditQuestions(node) || Number(index) === effectiveFields(node).length - 1" :aria-label="`Soruyu aşağı taşı: ${field.label}`" @click="moveField(node, Number(index), 1)">↓</button><button v-if="canEditQuestions(node)" class="remove-button" type="button" aria-label="Soruyu kaldır" @click="removeField(node, Number(index))">×</button></div></div>
              <label>{{ t('forms.questionText') }}<input v-model="field.label" :placeholder="t('forms.questionPlaceholder')" @blur="saveFields(node)"></label>
              <label v-if="selectedBranch && allBranches.find(item => item.id === selectedBranch)?.branch_type === 'international'">English question<input v-model="englishQuestion(node, Number(index)).label" placeholder="English question" @blur="saveEnglishFields(node)"></label>
              <label>Tablet talimatı<textarea v-model="field.help_text" rows="2" placeholder="Operatöre gösterilecek açıklama (isteğe bağlı)" @blur="saveFields(node)"></textarea></label>
              <label v-if="selectedBranch && allBranches.find(item => item.id === selectedBranch)?.branch_type === 'international'">English instruction<textarea v-model="englishQuestion(node, Number(index)).help_text" rows="2" placeholder="English instruction" @blur="saveEnglishFields(node)"></textarea></label>
              <div class="question-settings"><label>{{ t('forms.questionType') }}<select v-model="field.type" @change="updateQuestionType(node, field)"><option value="text">Metin</option><option value="number">Sayı</option><option value="date">Tarih / SKT</option><option value="date_time">Tarih ve saat</option><option value="end">Bitiş (tarih ve saat)</option><option value="temperature">Manuel sıcaklık</option><option value="checkbox">Evet / hayır</option><option value="select">Seçenekli cevap</option><option value="product">Ürün seçimi</option></select></label><label v-if="field.type === 'temperature'">Birim<input v-model="field.unit" placeholder="°C" @blur="saveFields(node)"></label><label v-if="field.type !== 'end'" class="required-check"><input v-model="field.required" type="checkbox" @change="saveFields(node)"> {{ t('forms.requiredAnswer') }}</label><small v-else class="field-type-note">Bitiş zamanı boş bırakılabilir. Boşsa form sonraki vardiyada da görünür.</small></div>
              <fieldset class="measurement-picker"><legend>Ölçüm şekilleri <small>· Soru türünden bağımsız</small></legend><p>Bu soruyu yanıtlarken kullanıcıdan seçmesini istediğiniz yöntemleri belirleyin. Kataloğu <button type="button" class="text-link" @click="visit('measurement-methods')">buradan</button> yönetin.</p><div v-if="measurementMethods.length" class="measurement-picker__options"><label v-for="method in measurementMethods" :key="method.id" :class="{ 'is-inactive': !method.active }"><input type="checkbox" :checked="field.measurement_method_ids?.includes(method.id) || false" :disabled="!canEditQuestions(node)" @change="toggleFieldMeasurementMethod(node, field, method.id, $event)"><span>{{ method.name }}</span><small>{{ method.active ? t('common.active') : t('common.inactive') }}</small></label></div><small v-else class="helper-copy">Önce Ölçüm şekilleri alanından yöntem ekleyin.</small></fieldset>
              <fieldset class="threshold-settings question-rules"><legend>{{ t('forms.questionRules') }}</legend><p>Yanıt bu koşulu sağladığında tablet ve raporda seçtiğiniz önem seviyesiyle gösterilir. Sayı ve manuel sıcaklıkta büyüklük karşılaştırmaları; metin ve seçeneklerde eşleşme koşulları kullanılabilir.</p><div v-for="(rule, ruleIndex) in (field.rules || [])" :key="`${field.id}-rule-${ruleIndex}`" class="question-rule-card"><div class="quick-question-head"><b>{{ rule.name || `Kural ${ruleIndex + 1}` }}</b><button v-if="canEditQuestions(node)" class="remove-button" type="button" @click="removeFieldRule(node, field, ruleIndex)">{{ t('forms.ruleDelete') }}</button></div><div class="quick-fields"><label>{{ t('forms.ruleName') }}<input v-model="rule.name" :disabled="!canEditQuestions(node)" :placeholder="t('forms.ruleNamePlaceholder')" @blur="persistFields(node)"></label><label>{{ t('forms.condition') }}<select v-model="rule.operator" :disabled="!canEditQuestions(node)" @change="updateFieldRule(node, field, rule)"><option value="gt">{{ t('forms.greaterThan') }}</option><option value="gte">{{ t('forms.greaterEqual') }}</option><option value="lt">{{ t('forms.lessThan') }}</option><option value="lte">{{ t('forms.lessEqual') }}</option><option value="eq">{{ t('forms.equals') }}</option><option value="neq">{{ t('forms.notEqual') }}</option><option value="contains">{{ t('forms.contains') }}</option><option value="not_contains">{{ t('forms.notContains') }}</option><option value="is_empty">{{ t('forms.isEmpty') }}</option><option value="not_empty">{{ t('forms.notEmpty') }}</option></select></label><label v-if="!['is_empty','not_empty'].includes(rule.operator)">Karşılaştırılacak değer<input v-model="rule.value" :disabled="!canEditQuestions(node)" :type="['gt','gte','lt','lte'].includes(rule.operator) ? 'number' : 'text'" step="any" placeholder="Değer" @blur="persistFields(node)"></label></div><div class="quick-fields"><label>Önem seviyesi<select v-model="rule.severity" :disabled="!canEditQuestions(node)" @change="updateFieldRule(node, field, rule)"><option value="info">{{ t('forms.information') }}</option><option value="warning">{{ t('forms.warning') }}</option><option value="critical">{{ t('forms.critical') }}</option></select></label><label>Gösterilecek açıklama / önlem<input v-model="rule.action" :disabled="!canEditQuestions(node)" placeholder="İsteğe bağlı" @blur="persistFields(node)"></label></div></div><button v-if="canEditQuestions(node)" class="outline-button" type="button" @click="addFieldRule(node, field)">＋ Kural ekle</button><p v-if="!(field.rules || []).length" class="question-rules-empty">Bu soru için henüz kural tanımlanmadı.</p></fieldset>
              <label v-if="field.type === 'select'">Cevap seçenekleri<input type="text" :value="(field.options || []).join(', ')" :placeholder="t('forms.answerOptionsPlaceholder')" @change="updateOptions(node, field, $event)"></label><p v-if="field.type === 'product'" class="product-question-hint">Şube çalışanı aktif ürün kataloğundan seçim yapar. Ürünleri <button type="button" class="text-link" @click="visit('products')">Ürünler</button> alanından yönetin.</p>
            </div><div v-if="canEditQuestions(node)" class="question-add-action"><span>Sorularda yaptığınız değişiklikler Kaydet düğmesini etkinleştirir. Alan dışına çıktığınızda otomatik kayıt da yapılır.</span><button class="add-field" type="button" @click="addField(node)">＋ Soru ekle</button></div></div><div v-if="!editableForms.length" class="library-empty-state"><span>☷</span><b>{{ selectedBranch && assigned.includes(selectedFormId || -1) && !savedAssigned.includes(selectedFormId || -1) ? 'Şubeye form ekleyin' : selectedBranch ? 'Şube içinden bir form seçin' : 'Düzenlemek için bir form seçin' }}</b><p>{{ selectedBranch && assigned.includes(selectedFormId || -1) && !savedAssigned.includes(selectedFormId || -1) ? 'Bir formu şube içine ekledikten sonra sorularını burada oluşturabilir ve düzenleyebilirsiniz.' : selectedBranch ? 'Soldaki şube ağacından bir form seçin veya “Bu şubeye form ve kategori ekle” düğmesiyle yeni bir form oluşturun.' : 'Soldaki klasörlerden bir form açın. Sorular, cevap türleri ve yönergeler bu alanda görünür.' }}</p></div></section></div><div v-if="showSingleFormCopy" class="modal-backdrop" @click.self="showSingleFormCopy = false"><form class="modal-card branch-form-modal" @submit.prevent="copySingleForm"><button type="button" class="modal-close" aria-label="Kapat" @click="showSingleFormCopy = false">×</button><p class="eyebrow">FORMU KOPYALA</p><h2>Hedef şubeyi seçin</h2><p class="modal-help">Seçilen form, soru alanları, vardiyaları ve kategorisiyle bağımsız bir kopya olarak eklenir. Aynı şubeyi seçerek aynı şubede ikinci bir kopya oluşturabilirsiniz.</p><label>Hedef şube<select v-model.number="copyTargetBranchId" required><option value="" disabled>Şube seçin</option><option v-for="branch in allBranches.filter(item => item.active)" :key="branch.id" :value="branch.id">{{ branch.name }}{{ branch.id === selectedBranch ? ' · mevcut şube' : '' }}</option></select></label><div class="branch-form-modal-actions"><button type="button" class="outline-button" @click="showSingleFormCopy = false">{{ t('common.cancel') }}</button><button class="primary" :disabled="!copyTargetBranchId">Formu kopyala <span>→</span></button></div></form></div><div v-if="showBranchCopy" class="modal-backdrop" @click.self="showBranchCopy = false"><form class="modal-card branch-form-modal" @submit.prevent="copyBranchForms"><button type="button" class="modal-close" aria-label="Kapat" @click="showBranchCopy = false">×</button><p class="eyebrow">ŞUBE PLANI KOPYALAMA</p><h2>Hedef şubeyi seçin</h2><p class="modal-help"><b>{{ branches.find(branch => branch.id === selectedBranch)?.name }}</b> şubesindeki formlar, kategorileri, soru alanları, zorunlulukları ve vardiya seçimleriyle hedef şubeye eklenecek. Hedefteki mevcut formlar korunur; aynı kaynaktan daha önce kopyalananlar yinelenmez.</p><label>Hedef şube<select v-model.number="copyTargetBranchId" required><option value="" disabled>Şube seçin</option><option v-for="branch in allBranches.filter(item => item.active && item.id !== selectedBranch)" :key="branch.id" :value="branch.id">{{ branch.name }}</option></select></label><div class="branch-form-modal-actions"><button type="button" class="outline-button" @click="showBranchCopy = false">{{ t('common.cancel') }}</button><button class="primary" :disabled="!copyTargetBranchId">Formları kopyala <span>→</span></button></div></form></div><div v-if="showBranchFormCreate" class="modal-backdrop" @click.self="showBranchFormCreate = false"><form class="modal-card branch-form-modal" @submit.prevent="createBranchForm"><button type="button" class="modal-close" aria-label="Kapat" @click="showBranchFormCreate = false">×</button><p class="eyebrow">{{ branches.find(branch => branch.id === selectedBranch)?.name || 'ŞUBE' }} · YENİ İÇERİK</p><h2>Şubeye form ekle</h2><p class="modal-help">Form ve sorular seçili şubeye özel kaydedilir. Var olan bir formu şablon seçerseniz bağımsız kopya oluşur; mevcut form ve cevapları değişmez.</p><label>Başlangıç<select v-model="branchFormDraft.source_form_id" @change="selectBranchFormTemplate"><option value="">Boş form oluştur</option><option v-for="form in sharedForms" :key="form.id" :value="form.id">{{ form.metadata?.category || (form.parent_id ? folderPath(nodes.find(item => item.id === form.parent_id)!) : 'Genel') }} · {{ form.title }}</option></select></label><label>Form adı<input v-model="branchFormDraft.title" required maxlength="160" placeholder="Örn. Açılış kontrolü"></label><template v-if="!branchFormDraft.source_form_id"><label>Üst kategori<select v-model="branchFormDraft.parent_id" @change="branchFormDraft.new_category = ''"><option value="">Üst kategori seçin</option><option v-for="folder in nodes.filter(item => item.type === 'folder')" :key="folder.id" :value="folder.id">{{ folderPath(folder) }}</option></select></label><label>veya yeni kategori oluştur<input v-model="branchFormDraft.new_category" maxlength="160" placeholder="Örn. Günlük kontroller" @input="branchFormDraft.parent_id = ''"></label></template><div v-else class="source-note">Şablonun kategorisi ve soruları kopyalanır. Kaynak form etkilenmez.</div><label>{{ t('forms.formMode') }}<select v-model="branchFormDraft.form_mode"><option value="required">Zorunlu — ilgili vardiyada görünür</option><option value="optional">Serbest — kullanıcı isterse doldurur</option></select></label><fieldset class="branch-shift-picker"><legend>Hangi vardiyalarda görünsün?</legend><label v-for="shift in ['1. Vardiya', '2. Vardiya']" :key="shift"><input v-model="branchFormDraft.shifts" type="checkbox" :value="shift"><span>{{ shiftLabel(shift) }}</span></label></fieldset><div class="branch-form-modal-actions"><button type="button" class="outline-button" @click="showBranchFormCreate = false">{{ t('common.cancel') }}</button><button class="primary">Formu şubeye ekle <span>→</span></button></div></form></div><div v-if="showBranchCategoryManager" class="modal-backdrop" @click.self="showBranchCategoryManager = false"><section class="modal-card folder-manager-modal" role="dialog" aria-modal="true" aria-labelledby="branchCategoryTitle"><button type="button" class="modal-close" aria-label="Kapat" @click="showBranchCategoryManager = false">×</button><p class="eyebrow">{{ branches.find(branch => branch.id === selectedBranch)?.name || 'ŞUBE' }} · ŞUBE İÇERİKLERİ</p><h2 id="branchCategoryTitle">Ana kategorileri yönet</h2><p class="modal-help">Pasif kategoriler tablette ve yeni form gönderimlerinde görünmez. Silmeden önce kategoriyi aktifleştirin; formlar korunup kategorisiz forma taşınır.</p><div v-if="!branchCategories.length" class="folder-manager-empty">Bu şubede henüz kategori yok.</div><div v-else class="folder-manager-list"><div v-for="category in branchCategories" :key="category.id" class="folder-manager-row"><span class="folder-manager-icon">▰</span><div class="folder-manager-info"><b>{{ category.name }}</b><small>{{ category.active ? 'Aktif · tablette görünür' : 'Pasif · tablette gizli' }}</small></div><button class="folder-manager-edit-button" type="button" @click="toggleBranchCategory(category)">{{ category.active ? 'Pasife al' : 'Aktifleştir' }}</button><button class="folder-manager-delete-button" type="button" :disabled="!category.active" :title="category.active ? 'Kategoriyi sil' : 'Silmek için önce aktifleştirin'" @click="deleteBranchCategory(category)">{{ t('common.delete') }}</button></div></div><div class="folder-manager-footer"><span>{{ branchCategories.length }} kategori</span><button class="outline-button" type="button" @click="showBranchCategoryManager = false">Kapat</button></div></section></div><div v-if="showFolderManager" class="modal-backdrop" @click.self="showFolderManager = false"><section class="modal-card folder-manager-modal" role="dialog" aria-modal="true" aria-labelledby="folderManagerTitle"><button type="button" class="modal-close" aria-label="Kapat" @click="showFolderManager = false">×</button><p class="eyebrow">ŞUBE İÇERİKLERİ</p><h2 id="folderManagerTitle">Klasörleri yönet</h2><p class="modal-help">Tüm klasörler ve konumları burada listelenir. Adını değiştirebilir veya klasörü silebilirsiniz. Silinen klasörün içeriği üst klasöre taşınır.</p><div v-if="!allFolders.length" class="folder-manager-empty">Henüz oluşturulmuş klasör yok.</div><div v-else class="folder-manager-list"><div v-for="folder in allFolders" :key="folder.id" class="folder-manager-row"><span class="folder-manager-icon">▰</span><div v-if="editingFolderId === folder.id" class="folder-manager-edit"><input v-model="folderNameDraft" :aria-label="`${folder.title} klasörünün yeni adı`" @keydown.enter.prevent="saveFolderRename(folder)" @keydown.esc="editingFolderId = null"><button class="folder-manager-save" type="button" @click="saveFolderRename(folder)">Kaydet</button><button class="folder-manager-cancel" type="button" @click="editingFolderId = null">{{ t('common.cancel') }}</button></div><div v-else class="folder-manager-info"><b>{{ folder.title }}</b><small>{{ folderPath(folder) }}</small><label v-if="selectedBranch && allBranches.find(item => item.id === selectedBranch)?.branch_type === 'international'" class="folder-translation-edit">English folder<input v-model="folderTranslations[folder.id]" :aria-label="`${folder.title} English name`" placeholder="English folder name" @blur="saveFolderTranslation(folder)"><button type="button" class="outline-button" :disabled="folderTranslationBusyId === folder.id" @click="translateFolder(folder)">{{ folderTranslationBusyId === folder.id ? 'Translating…' : 'Translate' }}</button></label></div><template v-if="editingFolderId !== folder.id"><button class="folder-manager-edit-button" type="button" @click="beginFolderRename(folder)">{{ t('common.edit') }}</button><button class="folder-manager-delete-button" type="button" @click="deleteQuickFolder(folder)">{{ t('common.delete') }}</button></template></div></div><div class="folder-manager-footer"><span>{{ allFolders.length }} klasör</span><button class="outline-button" type="button" @click="showFolderManager = false">Kapat</button></div></section></div><div v-if="showCreate" class="modal-backdrop" @click.self="showCreate = false"><form class="modal-card" @submit.prevent="createNode"><button type="button" class="modal-close" @click="showCreate = false">×</button><p class="eyebrow">ŞUBE İÇERİKLERİ</p><h2>{{ nodeDraft.type === 'folder' ? 'Yeni klasör oluştur' : 'Form ekle' }}</h2><p class="modal-help">{{ nodeDraft.type === 'folder' ? 'Formları düzenli tutmak için yeni bir ana klasör veya seçili üst klasörün altında alt klasör oluşturun.' : 'Form şablonu tablete atanabilen soru listesidir. Üst klasör seçerek kütüphanede düzenli tutabilirsiniz.' }}</p><label>İçerik türü<select v-model="nodeDraft.type"><option value="folder">Form klasörü</option><option value="form">Form şablonu</option></select></label><label>{{ nodeDraft.type === 'folder' ? 'Klasör adı' : 'Form adı' }}<input v-model="nodeDraft.title" required :placeholder="nodeDraft.type === 'folder' ? 'Örn. Günlük kontroller' : 'Örn. Açılış kontrolleri'"></label><label>Üst klasör<select v-model.number="nodeDraft.parent_id"><option :value="null">Ana klasör</option><option v-for="folder in nodes.filter(n => n.type === 'folder')" :key="folder.id" :value="folder.id">{{ folder.title }}</option></select></label><button class="primary wide">Oluştur <span>→</span></button></form></div></template>

        <template v-else-if="active === 'products'"><div class="page-heading"><div><p class="eyebrow">{{ t('products.catalog') }}</p><h1>{{ t('products.title') }}</h1><p class="muted">{{ t('products.description') }}</p></div></div><div class="products-layout"><form class="panel product-form" @submit.prevent="saveProduct"><p class="eyebrow">{{ editingProductId ? t('products.editHeading') : t('products.add') }}</p><h2>{{ editingProductId ? t('products.editHeading') : t('products.addHeading') }}</h2><label>{{ t('products.name') }}<input v-model="productDraft.name" required maxlength="160"  :placeholder="t('products.namePlaceholder')"></label><label>{{ t('products.category') }}<input v-model="productDraft.category" maxlength="120"  :placeholder="t('products.categoryPlaceholder')"></label><div class="product-form-actions"><button class="primary" type="submit">{{ editingProductId ? t('branches.saveChanges') : t('products.add') }} <span>→</span></button><button v-if="editingProductId" class="outline-button" type="button" @click="cancelProductEdit">{{ t('common.cancel') }}</button></div></form><section class="panel product-catalog"><div class="product-catalog-head"><div><p class="eyebrow">{{ t('products.available') }}</p><h2>{{ products.length }} {{ t('products.product') }} <small>· {{ products.filter(item => item.active).length }} {{ t('common.active') }}</small></h2></div><label class="product-search"><span aria-hidden="true">⌕</span><input v-model="productSearch" :placeholder="t('products.searchPlaceholder')" :aria-label="t('products.searchPlaceholder')"></label></div><div v-if="filteredProducts.length" class="product-list"><article v-for="product in filteredProducts" :key="product.id" class="product-row"><span class="product-mark">◉</span><span class="product-details"><b>{{ product.name }}</b><small>{{ product.category || t('products.uncategorized') }}</small></span><span :class="['product-state', product.active ? 'is-active' : 'is-inactive']">{{ product.active ? t('common.active') : t('common.inactive') }}</span><div class="product-actions"><button class="outline-button" type="button" @click="startProductEdit(product)">{{ t('common.edit') }}</button><button class="outline-button" type="button" @click="toggleProduct(product)">{{ product.active ? t('products.deactivate') : t('products.activate') }}</button><button class="product-remove" type="button" @click="deleteProduct(product)" :aria-label="`${product.name} ${t('products.deleteLabel')}`">{{ t('common.delete') }}</button></div></article></div><div v-else class="product-empty"><span>◉</span><b>{{ products.length ? t('products.noSearchResults') : t('products.emptyCatalog') }}</b><p>{{ products.length ? t('products.tryAnotherSearch') : t('products.emptyHint') }}</p></div></section></div></template>

        <template v-else-if="active === 'measurement-methods'"><div class="page-heading"><div><p class="eyebrow">{{ t('measurements.catalog') }}</p><h1>{{ t('measurements.title') }}</h1><p class="muted">{{ t('measurements.description') }}</p></div></div><div class="products-layout"><form class="panel product-form" @submit.prevent="saveMeasurementMethod"><p class="eyebrow">{{ editingMeasurementMethodId ? t('measurements.edit') : t('measurements.add') }}</p><h2>{{ editingMeasurementMethodId ? t('measurements.name') : t('measurements.add') }}</h2><label>{{ t('measurements.name') }}<input v-model="measurementMethodDraft.name" required maxlength="160" :placeholder="t('measurements.examplePlaceholder')"></label><div class="product-form-actions"><button class="primary" type="submit">{{ editingMeasurementMethodId ? t('branches.saveChanges') : t('measurements.add') }} <span>→</span></button><button v-if="editingMeasurementMethodId" class="outline-button" type="button" @click="cancelMeasurementMethodEdit">{{ t('common.cancel') }}</button></div></form><section class="panel product-catalog"><div class="product-catalog-head"><div><p class="eyebrow">{{ t('measurements.catalog') }}</p><h2>{{ measurementMethods.length }} {{ t('measurements.title') }} <small>· {{ measurementMethods.filter(item => item.active).length }} {{ t('common.active') }}</small></h2></div></div><div v-if="measurementMethods.length" class="product-list"><article v-for="method in measurementMethods" :key="method.id" class="product-row"><span class="product-mark">⌁</span><span class="product-details"><b>{{ method.name }}</b><small>{{ t('measurements.assignable') }}</small></span><span :class="['product-state', method.active ? 'is-active' : 'is-inactive']">{{ method.active ? t('common.active') : t('common.inactive') }}</span><div class="product-actions"><button class="outline-button" type="button" @click="startMeasurementMethodEdit(method)">{{ t('common.edit') }}</button><button class="outline-button" type="button" @click="toggleMeasurementMethod(method)">{{ method.active ? t('measurements.deactivate') : t('measurements.activate') }}</button></div></article></div><div v-else class="product-empty"><span>⌁</span><b>{{ t('measurements.noMethods') }}</b><p>{{ t('measurements.examples') }}</p></div></section></div></template>

        <template v-else-if="active === 'library'"><div class="page-heading"><div><p class="eyebrow">{{ t('training.eyebrow') }}</p><h1>{{ t('training.title') }}</h1><p class="muted">{{ t('training.description') }}</p></div></div><div class="split-layout"><section class="panel"><div class="panel-head"><div><p class="eyebrow">{{ t('training.published') }}</p><h2>{{ documents.length }} {{ t('training.document') }}</h2></div></div><div v-for="doc in documents" :key="doc.id" class="document-row"><span class="doc-type">{{ doc.mime_type.includes('pdf') ? 'PDF' : doc.mime_type.includes('image') ? 'IMG' : 'DOC' }}</span><span class="doc-copy"><b>{{ doc.title }}</b><small>{{ doc.original_name }} · {{ new Date(doc.created_at).toLocaleDateString('tr-TR') }}</small></span><button class="outline-button" @click="getDocument(doc)">{{ t('training.view') }} ↗</button></div><div v-if="!documents.length" class="empty-state">{{ t('training.empty') }}</div></section><form class="panel form-panel" @submit.prevent="uploadDocument"><p class="eyebrow">{{ t('training.newResource') }}</p><h2>{{ t('training.addDocument') }}</h2><label>{{ t('training.displayTitle') }}<input v-model="uploadTitle" :placeholder="t('training.fileNameHint')"></label><label>{{ t('training.file') }}<input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp" @change="upload = ($event.target as HTMLInputElement).files?.[0] || null"></label><small class="helper-copy">{{ t('training.fileTypes') }}</small><button class="primary wide" :disabled="!upload">{{ t('training.upload') }} <span>↑</span></button></form></div></template>

        <template v-else-if="active === 'reports'">
          <div class="page-heading"><div><p class="eyebrow">{{ t('reports.eyebrow') }}</p><h1>{{ reportView === 'daily' ? t('reports.dailyTitle') : t('reports.monthlyTitle') }}</h1><p class="muted">{{ reportView === 'daily' ? t('reports.dailyDescription') : t('reports.monthlyDescription') }}</p></div><div class="reports-view-switch" aria-label="Rapor görünümü"><button type="button" :class="{ selected: reportView === 'daily' }" :aria-pressed="reportView === 'daily'" @click="selectReportView('daily')">{{ t('reports.daily') }}</button><button type="button" :class="{ selected: reportView === 'monthly' }" :aria-pressed="reportView === 'monthly'" @click="selectReportView('monthly')">{{ t('reports.monthly') }}</button></div></div>
          <div v-if="reportView === 'daily'" class="report-toolbar panel"><label>{{ t('reports.date') }}<input v-model="reportDate" type="date" @change="loadReport"></label><label>{{ t('reports.branch') }}<select v-model="reportBranchId"><option value="">{{ t('reports.allBranches') }}</option><option v-for="b in report?.branches || []" :key="b.branch_id" :value="b.branch_id">{{ b.branch }}</option></select></label><label>{{ t('reports.shift') }}<select v-model="reportShift"><option value="1. Vardiya">{{ t('common.shiftOne') }}</option><option value="2. Vardiya">{{ t('common.shiftTwo') }}</option></select></label><button class="primary" @click="exportReport">{{ t('reports.exportPdf') }} <span>↓</span></button></div>
          <div v-else class="report-toolbar panel monthly-report-toolbar"><label>{{ t('reports.month') }}<input v-model="reportMonth" type="month" :max="new Date().toLocaleDateString('en-CA').slice(0, 7)" @change="loadMonthlyReport"></label><label>{{ t('reports.branch') }}<select v-model="reportBranchId" @change="loadMonthlyReport"><option value="">{{ t('reports.allBranches') }}</option><option v-for="branch in allBranches" :key="branch.id" :value="branch.id">{{ branch.name }}</option></select></label><small>{{ t('reports.monthNote') }}</small></div>
          <div v-if="reportView === 'monthly'" class="monthly-report">
            <p v-if="monthlyBusy" class="empty-state panel">{{ t('reports.loadingMonthly') }}</p>
            <template v-else-if="monthlyReport">
              <p class="monthly-report-note">Oran, tamamlanan zorunlu form-vardiya sayısının beklenen form-vardiya sayısına bölünmesiyle hesaplanır. Bu ay {{ monthlyReport.through }} tarihine kadar olan günler dahil edilmiştir.</p>
              <div v-if="monthlyReport.branches.length" class="monthly-report-grid">
                <article v-for="branch in monthlyReport.branches" :key="branch.branch_id" class="monthly-branch-card">
                  <header class="monthly-branch-heading"><div><p class="eyebrow">{{ t('reports.branch') }}</p><h2>{{ branch.branch }}</h2></div><span :class="['monthly-change', completionChangeClass(branch.change)]">{{ completionChangeText(branch.change) }}</span></header>
                  <div class="monthly-branch-comparison">
                    <div><small>{{ reportMonthLabel(monthlyReport.previous_month) }}</small><b>{{ branch.previous.percent === null ? '—' : formatPercent(branch.previous.percent, language) }}</b><span>{{ branch.previous.completed }} / {{ branch.previous.expected }} form-vardiya</span></div>
                    <div class="is-current"><small>{{ reportMonthLabel(monthlyReport.month) }} · güncel</small><b>{{ branch.current.percent === null ? '—' : formatPercent(branch.current.percent, language) }}</b><span>{{ branch.current.completed }} / {{ branch.current.expected }} form-vardiya</span></div>
                  </div>
                  <div class="monthly-units"><div class="monthly-units-heading"><b>{{ t('reports.byUnit') }}</b><span>{{ t('reports.previousToCurrent') }}</span></div>
                    <div v-for="unit in branch.units" :key="unit.name" class="monthly-unit-row"><b>{{ unit.name }}</b><span>{{ unit.previous.percent === null ? '—' : formatPercent(unit.previous.percent, language) }} <i>→</i> {{ unit.current.percent === null ? '—' : formatPercent(unit.current.percent, language) }}</span><strong :class="completionChangeClass(unit.change)">{{ completionChangeText(unit.change) }}</strong></div>
                    <p v-if="!branch.units.length" class="monthly-unit-empty">{{ t('reports.noAssignedUnits') }}</p>
                  </div>
                </article>
              </div>
              <p v-else class="empty-state panel">{{ t('reports.noBranches') }}</p>
            </template>
          </div>
          <div v-if="reportView === 'daily' && report" class="report-summary-grid"><article class="report-summary-card report-summary-card--green"><small>{{ t('reports.completedForms') }}</small><b>{{ submittedFormCount }}</b><span>{{ t('reports.selectedScope') }}</span></article><article class="report-summary-card report-summary-card--amber"><small>{{ t('reports.missingRequired') }}</small><b>{{ missingFormCount }}</b><span>{{ t('reports.awaitingSubmission') }}</span></article><article class="report-summary-card report-summary-card--red"><small>{{ t('reports.riskForms') }}</small><b>{{ riskyFormCount }}</b><span>{{ t('reports.warningOrCritical') }}</span></article><article class="report-summary-card"><small>{{ t('reports.requiredCompletion') }}</small><b>{{ requiredCount ? formatPercent(completedCount / requiredCount * 100, language) : formatPercent(0, language) }}</b><span>{{ completedCount }} / {{ requiredCount }} {{ t('reports.formsCount') }}</span><i><span :style="{ width: requiredCount ? `${completedCount / requiredCount * 100}%` : '0%' }"></span></i></article></div>
          <div v-if="reportView === 'daily' && report" class="report-category-list">
            <details v-for="group in reportCategoryGroups" :key="group.name" class="report-category">
              <summary>
                <span class="report-category__title"><span class="report-category__icon">▤</span><span><b>{{ group.name }}</b><small>{{ t('reports.mainFolder') }} · {{ group.branches.length }} {{ t('reports.branchesCount') }}</small></span></span>
                <span class="report-category__meta">{{ group.branches.reduce((sum: number, branch: any) => sum + branch.forms.length, 0) }} form <i></i> <span>＋</span></span>
              </summary>
              <div class="report-category__branches">
                <details v-for="branch in group.branches" :key="branch.branch_id" class="panel report-branch">
                  <summary class="report-branch__summary">
                    <span class="report-branch__identity"><span class="report-branch__icon">⌖</span><span><b>{{ branch.branch }}</b><small>{{ branch.forms.length }} form · {{ reportDate }} · {{ reportShift }}</small></span></span>
                    <span class="report-branch__status"><b>{{ branchRequiredStats(branch).completed }} / {{ branchRequiredStats(branch).total }}</b><small>zorunlu tamamlandı</small><i>＋</i></span>
                  </summary>
                  <div class="report-branch__content">
                    <div class="report-branch-progress"><span>{{ t('reports.requiredProgress') }}</span><b>{{ formatPercent(branchRequiredStats(branch).percent, language) }}</b><i><span :style="{ width: `${branchRequiredStats(branch).percent}%` }"></span></i></div>
                    <div class="report-form-groups">
                      <div class="report-group"><h3>{{ t('reports.completedForms') }} <span>{{ branch.forms.filter((form: any) => form.submission).length }}</span></h3>
                        <article v-for="form in branch.forms.filter((item: any) => item.submission)" :key="form.id" class="report-form report-form--submitted">
                          <span class="status-check done">✓</span>
                          <div class="report-form__content">
                            <div class="report-form__heading"><b>{{ form.title }}</b><span class="status-label done">{{ form.submission_entries?.length || 1 }} gönderim</span></div>
                            <div v-for="(submission, submissionIndex) in (form.submission_entries?.length ? form.submission_entries : [form.submission])" :key="submission.id || `${form.id}-${submissionIndex}`" class="report-submission-card">
                              <div class="report-submission-card__heading"><b>Gönderim {{ reportSubmissionNumber(form, submissionIndex) }}</b><span>{{ reportTime(submission.submitted_at) }}</span></div>
                              <div class="report-form__meta"><span>{{ form.form_mode === 'optional' ? 'Serbest form' : 'Zorunlu form' }}</span><span>{{ submission.user || 'Kullanıcı bilgisi yok' }}</span><span>{{ reportShift }}</span><span>{{ (submission.answer_rows || []).filter((answer: any) => answer.value !== null && answer.value !== '').length }}/{{ (submission.answer_rows || []).length }} cevap</span></div>
                              <details class="report-answers report-answers--always-open"><summary>Cevaplar <span>{{ (submission.answer_rows || []).filter((answer: any) => answer.value !== null && answer.value !== '').length }} / {{ (submission.answer_rows || []).length }}</span></summary>
                                <div v-for="answer in submission.answer_rows || []" :key="answer.id" :class="['report-answer', { 'report-answer--risk': isCritical(answer) || isRisky(answer), 'report-answer--empty': answer.value === null || answer.value === '' }]">
                                  <b>{{ answer.label }}</b><span>{{ answerText(answer.value) }}{{ answer.unit ? ` ${answer.unit}` : '' }} <small v-if="answer.measurement_method" class="measurement-answer">Ölçüm şekli: {{ answer.measurement_method }}</small><strong v-if="isCritical(answer)" class="risk-label">{{ (answer.rules || []).find((rule: FieldRule) => rule.severity === 'critical' && ruleMatches(rule, answer.value))?.name || 'Kritik' }}{{ (answer.rules || []).find((rule: FieldRule) => rule.severity === 'critical' && ruleMatches(rule, answer.value))?.action || answer.corrective_action ? ` · ${(answer.rules || []).find((rule: FieldRule) => rule.severity === 'critical' && ruleMatches(rule, answer.value))?.action || answer.corrective_action}` : '' }}</strong><strong v-else-if="isRisky(answer)" class="risk-label">{{ (answer.rules || []).find((rule: FieldRule) => rule.severity === 'warning' && ruleMatches(rule, answer.value))?.name || 'Uyarı' }}</strong><strong v-else-if="(answer.rules || []).some((rule: FieldRule) => rule.severity === 'info' && ruleMatches(rule, answer.value))" class="info-label">{{ (answer.rules || []).find((rule: FieldRule) => rule.severity === 'info' && ruleMatches(rule, answer.value))?.name }}</strong></span>
                                  <p v-if="answer.note" class="report-answer-note"><b>Açıklama:</b> {{ answer.note }}</p>
                                </div>
                              </details>
                            </div>
                          </div>
                        </article>
                        <p v-if="!branch.forms.some((form: any) => form.submission)" class="report-group-empty">Bu vardiyada tamamlanmış form yok.</p>
                      </div>
                      <div class="report-group report-group--risk"><h3>{{ t('reports.riskForms') }} <span>{{ branch.forms.filter((form: any) => reportRiskCount(form) > 0).length }}</span></h3>
                        <article v-for="form in branch.forms.filter((item: any) => reportRiskCount(item) > 0)" :key="form.id" class="report-risk-form">
                          <div class="report-risk-form__heading"><b>{{ form.title }}</b><span>{{ reportRiskCount(form) }} riskli cevap</span></div>
                          <div v-for="answer in reportRiskAnswers(form)" :key="answer.id" class="report-risk-answer" :class="{ 'is-critical': isCritical(answer) }"><b>{{ answer.label }}</b><span>{{ answerText(answer.value) }}{{ answer.unit ? ` ${answer.unit}` : '' }}</span><strong>{{ isCritical(answer) ? 'Kritik' : 'Uyarı' }}</strong><p v-if="answer.note">Açıklama: {{ answer.note }}</p></div>
                        </article>
                        <p v-if="!branch.forms.some((form: any) => reportRiskCount(form) > 0)" class="report-group-empty">Risk içeren cevap yok.</p>
                      </div>
                      <div class="report-group"><h3>Tamamlanmayan formlar <span>{{ branch.forms.filter((form: any) => !form.submission).length }}</span></h3><article v-for="form in branch.forms.filter((item: any) => !item.submission)" :key="form.id" class="report-missing-form"><b>{{ form.title }}</b><span>{{ form.form_mode === 'optional' ? 'Serbest form · Başlatılmadı' : 'Zorunlu · Bu vardiyada gönderilmedi' }}</span></article><p v-if="!branch.forms.some((form: any) => !form.submission)" class="report-group-empty">Tamamlanmayan form yok.</p></div>
                    </div>
                    <details class="report-optional-group"><summary>Serbest formlar <span>{{ branch.forms.filter((form: any) => form.form_mode === 'optional').length }}</span></summary><p>Serbest formlar kullanıcı tarafından başlatıldığında rapora eklenir; tamamlanmayanlar zorunlu eksik sayısına girmez.</p><div v-for="form in branch.forms.filter((item: any) => item.form_mode === 'optional')" :key="form.id" class="report-optional-row"><b>{{ form.title }}</b><span>{{ form.submission ? `Tamamlandı · ${reportTime(form.submission.submitted_at)}` : 'Başlatılmadı' }}</span></div></details>
                    <div v-if="!branch.forms.length" class="empty-state compact">Bu şubeye form atanmamış.</div>
                  </div>
                </details>
              </div>
            </details>
            <p v-if="!reportCategoryGroups.length" class="empty-state panel">Seçili vardiya için görüntülenecek şube raporu yok.</p>
          </div>
        </template>

        <template v-else-if="active === 'team'"><div v-if="editingUser" class="modal-backdrop" @click.self="editingUser = null"><form class="modal-card team-modal" @submit.prevent="saveUser"><button type="button" class="modal-close" @click="editingUser = null">×</button><p class="eyebrow">EKİP ÜYESİ</p><h2>{{ t('users.editUser') }}</h2><label>{{ t('users.fullName') }}<input v-model="editingUser.name" required></label><label>{{ t('users.email') }}<input v-model="editingUser.email" type="email" required></label><label>{{ t('users.password') }}<input v-model="editingUser.password" type="password" minlength="12" :placeholder="t('users.blankPasswordHint')"><small>{{ t('users.passwordLength') }}</small></label><label>{{ t('users.role') }}<select v-model="editingUser.role" :disabled="editingUser.role === 'super_admin' || editingUser.id === user?.id"><option value="super_admin" v-if="editingUser.role === 'super_admin'">{{ t('users.superAdmin') }}</option><option value="admin">{{ t('users.admin') }}</option><option value="branch_admin">{{ t('users.branchAdmin') }}</option><option value="branch_user">{{ t('users.branchUser') }}</option></select></label><label class="inline-choice"><input v-model="editingUser.active" type="checkbox" :disabled="editingUser.id === user?.id"> {{ t('users.accountActive') }}</label><fieldset><legend>{{ t('users.branchAccess') }}</legend><label v-for="branch in allBranches" :key="branch.id" class="branch-choice"><input v-model="editingUser.branch_ids" type="checkbox" :value="branch.id">{{ branch.name }}{{ branch.active ? '' : ' (pasif)' }}</label></fieldset><label class="inline-choice"><input v-model="editingUser.notify_missing_forms" type="checkbox"> {{ t('users.notifyMissing') }}</label><button class="primary wide">{{ t('branches.saveChanges') }}</button></form></div><div class="page-heading"><div><p class="eyebrow">{{ t('users.management') }}</p><h1>{{ t('users.title') }}</h1><p class="muted">{{ t('users.description') }}</p></div></div><div class="split-layout"><section class="panel"><div class="panel-head"><div><p class="eyebrow">{{ t('users.members') }}</p><h2>{{ users.length }} {{ t('users.userCount') }}</h2></div></div><div class="team-members"><article v-for="person in users" :key="person.id" class="team-member"><div class="team-member__identity"><span class="team-member__avatar">{{ person.name.slice(0, 1).toLocaleUpperCase('tr-TR') }}</span><div class="team-member__details"><div class="team-member__name"><b>{{ person.name }}</b><span :class="['team-status', person.active ? 'is-active' : 'is-inactive']"><i></i>{{ person.active ? t('users.active') : t('users.inactive') }}</span></div><span class="team-member__email">{{ person.email }}</span></div></div><div class="team-member__access"><span class="team-member__role">{{ person.role === 'admin' || person.role === 'super_admin' ? t('users.adminRole') : person.role === 'branch_admin' ? t('users.branchAdminRole') : t('users.branchUserRole') }}</span><div class="team-member__branches"><span v-for="branch in (person.branches || [])" :key="branch" class="team-branch">{{ branch }}</span><small v-if="(person.role === 'branch_user' || person.role === 'branch_admin') && !person.branches?.length">Şube atanmamış</small></div></div><div class="team-member__actions"><button class="team-edit" type="button" @click="editUser(person)">{{ t('common.edit') }}</button><button v-if="person.id !== user?.id && person.role !== 'super_admin'" class="team-delete" type="button" @click="deleteUser(person)">{{ t('common.delete') }}</button></div></article></div><p class="eyebrow" style="margin-top:22px">{{ t('users.roleScope') }}</p><h2>{{ t('users.branchUserTitle') }}</h2><p class="helper-copy">{{ t('users.roleDescription') }}</p><div class="role-card"><span class="avatar">Ş</span><div><b>{{ t('users.branchTeam') }}</b><small>{{ t('users.tabletAndTraining') }}</small></div></div><div class="role-card"><span class="avatar admin-avatar">Y</span><div><b>{{ t('users.admin') }}</b><small>{{ t('users.administratorScope') }}</small></div></div><div class="role-card"><span class="avatar admin-avatar">Ş</span><div><b>{{ t('users.branchAdmin') }}</b><small>{{ t('users.branchAdministratorScope') }}</small></div></div></section><form class="panel form-panel" @submit.prevent="createUser"><p class="eyebrow">{{ t('users.newUser') }}</p><h2>{{ t('users.createAccess') }}</h2><label>{{ t('users.fullName') }}<input v-model="newUser.name" required></label><label>{{ t('users.email') }}<input v-model="newUser.email" type="email" required></label><label>{{ t('users.newPassword') }}<input v-model="newUser.password" type="password" minlength="12" required><small>{{ t('users.passwordLength') }}</small></label><label>{{ t('users.role') }}<select v-model="newUser.role"><option value="branch_user">{{ t('users.branchUser') }}</option><option value="branch_admin">{{ t('users.branchAdmin') }}</option><option value="admin">{{ t('users.admin') }}</option></select></label><fieldset v-if="newUser.role === 'branch_user' || newUser.role === 'branch_admin'"><legend>{{ t('users.branchAccess') }}</legend><label v-for="branch in allBranches.filter(item => item.active)" :key="branch.id" class="branch-choice"><input v-model="newUser.branch_ids" type="checkbox" :value="branch.id">{{ branch.name }}</label></fieldset><label class="inline-choice"><input v-model="newUser.notify_missing_forms" type="checkbox"> {{ t('users.notifyMissing') }}</label><button class="primary wide">{{ t('users.createUser') }} <span>→</span></button></form></div></template>
      </div>
    </section>
  </div>
<div v-if="showTranslationModal" class="modal-backdrop" @click.self="showTranslationModal = false"><section class="modal-card branch-form-modal translation-modal" role="dialog" aria-modal="true" aria-labelledby="translationTitle"><button type="button" class="modal-close" aria-label="Kapat" @click="showTranslationModal = false">×</button><p class="eyebrow">FORM ÇEVİRİSİ</p><h2 id="translationTitle">Soruları gözden geçir</h2><p class="modal-help">Türkçe kaynak sorular korunur. İngilizce çeviriler “English” seçildiğinde yurt dışı şube tabletlerinde gösterilir. Metinleri kaydetmeden önce düzenleyebilirsiniz.</p><label>Form adı<input v-model="translationDraft.title"></label><div v-for="(field, index) in translationDraft.fields" :key="field.id" class="translation-field"><b>{{ String(index + 1).padStart(2, '0') }} · {{ effectiveFields(nodes.find(item => item.id === selectedFormId) || { fields: [] } as any)[index]?.label || field.id }}</b><label>Çevrilmiş soru<input v-model="field.label"></label><label v-if="field.help_text">Çevrilmiş talimat<textarea v-model="field.help_text" rows="2"></textarea></label><div v-for="(option, optionIndex) in field.options || []" :key="`${field.id}-option-${optionIndex}`" class="translation-option"><label>Seçenek {{ optionIndex + 1 }} ({{ effectiveFields(nodes.find(item => item.id === selectedFormId) || { fields: [] } as any)[index]?.options?.[optionIndex] || '' }})<input :value="option" @input="setEnglishOption(field, optionIndex, $event)"></label></div></div><div class="branch-form-modal-actions"><button type="button" class="outline-button" @click="showTranslationModal = false">{{ t('common.cancel') }}</button><button class="primary" type="button" @click="selectedFormId && nodes.find(item => item.id === selectedFormId) && saveTranslation(nodes.find(item => item.id === selectedFormId)!)">Çeviriyi kaydet</button></div></section></div></template>

<style scoped>
.login-card { position: relative; }
.login-card > .language-switcher { position: absolute; top: 18px; right: 18px; width: 190px; border-color: #e7e0d0; background: #fffdf8; }
.login-card > :deep(.language-switcher .language-switcher__icon) { color: #926813; }
.login-card > :deep(.language-switcher button) { color: #766c57; }
.login-card > :deep(.language-switcher button[aria-pressed="true"]) { color: #292216; }
.sidebar-bottom > .language-switcher { margin: 0 1px 12px; }
@media (max-width: 720px) {
  .sidebar-bottom { display: block; margin-top: 8px; }
  .sidebar-bottom .system-status { padding: 10px 5px; }
  .sidebar-bottom .profile { padding: 10px 5px 2px; }
}
@media (max-width: 700px) { .login-card > .language-switcher { width: 176px; top: 12px; right: 12px; } }
</style>
