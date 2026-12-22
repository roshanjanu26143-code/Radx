/** Required documents for each kind of person. Kept in step with private.person_document_types() in the database. */
export type PersonType = 'Student' | 'Teacher' | 'Staff' | 'Driver & Cleaner'
export type RequiredDocument = { key: string; label: string; hint?: string }

const PAN: RequiredDocument = { key: 'pan_card', label: 'PAN Card' }
const AADHAAR: RequiredDocument = { key: 'aadhaar', label: 'Aadhar Proof', hint: 'Front and back' }
const NATIVE: RequiredDocument = { key: 'nativity_certificate', label: 'Native Certificate' }
const BANK: RequiredDocument = { key: 'bank_details', label: 'Banking Details', hint: 'Passbook first page or cancelled cheque' }

export const REQUIRED_DOCUMENTS: Record<PersonType, RequiredDocument[]> = {
  Student: [
    { key: 'transfer_certificate', label: 'TC', hint: 'Transfer Certificate' },
    { key: 'community_certificate', label: 'Community Certificate' },
    NATIVE,
    { key: 'birth_certificate', label: 'Birth Certificate' },
    AADHAAR,
  ],
  Teacher: [{ key: 'degree_certificate', label: 'Degree Certificate' }, PAN, AADHAAR, NATIVE, BANK],
  Staff: [{ key: 'degree_certificate', label: 'Degree Certificate / Eligibility' }, PAN, AADHAAR, NATIVE, BANK],
  'Driver & Cleaner': [{ key: 'driving_license', label: 'Driving License Proof' }, PAN, AADHAAR, NATIVE, BANK],
}

/** Cleaners do not drive, so the driving license is only asked from drivers. */
export const requiredFor = (type: PersonType, workRole?: string | null) =>
  REQUIRED_DOCUMENTS[type].filter(doc => !(doc.key === 'driving_license' && workRole === 'Cleaner'))
