import { supabase } from '../../lib/supabase'
import type { PersonType } from './requirements'

const BUCKET = 'school-admission-documents'
export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_FILES = 5
const EXTENSIONS: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
export const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp'

export type DocPerson = { id: string; type: PersonType; name: string; work_role: string | null; standard: string | null; section: string | null }
export type DocFile = { id: string; person_id: string; doc_type: string; file_name: string; storage_path: string; mime_type: string; size_bytes: number; uploaded_at: string; can_remove: boolean }
export type Overview = { people: DocPerson[]; documents: DocFile[] }

export async function loadOverview(schoolId: string): Promise<Overview> {
  const { data, error } = await supabase.rpc('get_person_documents_overview', { p_school_id: schoolId })
  if (error) throw new Error(error.message)
  return data as Overview
}

export const checkFile = (file: File) => {
  if (!EXTENSIONS[file.type]) return `"${file.name}" is not a PDF, JPG, PNG or WebP file.`
  if (!file.size) return `"${file.name}" is empty.`
  if (file.size > MAX_FILE_BYTES) return `"${file.name}" is larger than 10 MB.`
  return ''
}

export async function uploadDocument(schoolId: string, personId: string, docType: string, file: File): Promise<DocFile> {
  const path = `${schoolId}/${personId}/${docType}/${crypto.randomUUID()}.${EXTENSIONS[file.type]}`
  const bucket = supabase.storage.from(BUCKET)
  const { error: uploadError } = await bucket.upload(path, file, { contentType: file.type, upsert: false })
  if (uploadError) throw new Error(uploadError.message)
  const { data, error } = await supabase.from('school_person_documents').insert({
    school_id: schoolId, person_id: personId, doc_type: docType, file_name: file.name.slice(-200),
    storage_path: path, mime_type: file.type, size_bytes: file.size,
  }).select('id,person_id,doc_type,file_name,storage_path,mime_type,size_bytes,uploaded_at').single()
  if (error) {
    await bucket.remove([path])
    throw new Error(error.message)
  }
  return { ...data, can_remove: true }
}

/** The file goes first: if that fails, the row stays and the person can try again. */
export async function removeDocument(file: DocFile) {
  const { error: fileError } = await supabase.storage.from(BUCKET).remove([file.storage_path])
  if (fileError) throw new Error(fileError.message)
  const { data, error } = await supabase.from('school_person_documents').delete().eq('id', file.id).select('id')
  if (error) throw new Error(error.message)
  if (!data?.length) throw new Error('You can only remove files that you uploaded.')
}

/** Short-lived private link. */
export async function documentLink(file: DocFile, download = false) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(file.storage_path, 60, download ? { download: file.file_name } : undefined)
  if (error) throw new Error(error.message)
  return data.signedUrl
}
