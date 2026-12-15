import { supabase } from '../../lib/supabase'
import { AiServiceError, callAi } from './api'

export type KnowledgeDocument = {
  id: string; title: string; category: string; file_name: string; mime_type: string; size_bytes: number
  status: 'uploaded' | 'processing' | 'indexed' | 'failed'; error_message: string | null; chunk_count: number; created_at: string; indexed_at: string | null
}

export const DOCUMENT_CATEGORIES: { value: string; label: string }[] = [
  { value: 'policy', label: 'School policy' },
  { value: 'academic_guidelines', label: 'Academic guidelines' },
  { value: 'examination_rules', label: 'Examination rules' },
  { value: 'fee_policy', label: 'Fee policy' },
  { value: 'handbook', label: 'School handbook' },
  { value: 'circular', label: 'Circular' },
  { value: 'administrative', label: 'Administrative instructions' },
  { value: 'other', label: 'Other reference' },
]

const MIME: Record<string, string> = {
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}
export const ACCEPT = '.pdf,.docx,.txt,.md,.csv'
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024

export async function listDocuments(schoolId: string): Promise<KnowledgeDocument[]> {
  const { data, error } = await supabase.from('ai_documents').select('id,title,category,file_name,mime_type,size_bytes,status,error_message,chunk_count,created_at,indexed_at')
    .eq('school_id', schoolId).order('created_at', { ascending: false })
  if (error) throw error
  return (data || []) as KnowledgeDocument[]
}

/** Uploads into the school's private folder, then asks the AI service to validate and index it. */
export async function uploadKnowledgeDocument(schoolId: string, file: File, title: string, category: string) {
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() || ''
  const contentType = MIME[ext]
  if (!contentType) throw new AiServiceError('document_invalid', 'Only PDF, DOCX, TXT, MD and CSV files can be added.')
  if (file.size > MAX_UPLOAD_BYTES) throw new AiServiceError('document_invalid', 'The file is larger than 10 MB.')
  if (file.size === 0) throw new AiServiceError('document_invalid', 'The file is empty.')
  const safeName = file.name.replace(/[^A-Za-z0-9 ._()-]/g, '_').slice(-140)
  const path = `${schoolId}/${crypto.randomUUID()}/${safeName}`
  const { error } = await supabase.storage.from('ai-knowledge').upload(path, file, { contentType, upsert: false })
  if (error) throw new AiServiceError('document_failed', /bucket/i.test(error.message) ? 'Knowledge storage is not set up yet. Ask RADX to apply the AI update.' : `Upload failed: ${error.message}`, true)
  return callAi<{ document: KnowledgeDocument }>('document_register', schoolId, { storage_path: path, title: title.trim(), category })
}

export const deleteDocument = (schoolId: string, id: string) => callAi('document_delete', schoolId, { document_id: id })
export const reindexDocument = (schoolId: string, id: string) => callAi('document_reindex', schoolId, { document_id: id })
