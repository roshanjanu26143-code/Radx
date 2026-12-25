/**
 * Menu wording. The keys are the page names stored in role permissions and in
 * page links, so change only the values here; a page without an entry shows its own name.
 */
const GROUP_LABELS: Record<string, string> = { 'School Plan': 'School design' }

const PAGE_LABELS: Record<string, Record<string, string>> = {
  Admission: { 'Create Student': 'Student', 'Create Teacher': 'Teacher', 'Create Staff': 'Staff', 'Create Driver & Cleaner': 'Driver & cleaner', Documentation: 'Documents' },
  Academic: { 'Exam Schedule': 'Exam schedule', 'Attendance Reports': 'Attendance reports', 'Seat Allotment': 'Seat allotment', 'Student Performance': 'Student performance', 'Marks Entry': 'Mark entry', 'Teacher Allotment': 'Teacher allotment', Attendance: 'QR attendance' },
  Transport: { Students: 'Bus students', 'Bus Devices': 'Bus devices', 'Parent Access': 'Parent access' },
  Hostel: { 'Hostel Overview': 'Overview', 'Hostel Buildings': 'Buildings', 'Rooms & Beds': 'Rooms & beds', 'Hostel Allocation': 'Student allocation', 'Hostel Attendance': 'Attendance', 'Hostel Visitors': 'Visitor management', 'Food & Mess': 'Food & mess', 'Hostel Complaints': 'Complaints & maintenance', 'Hostel Fees': 'Hostel fees', 'Hostel Leave': 'Leave management', 'Hostel Staff': 'Staff management', 'Hostel Reports': 'Reports', 'Hostel Settings': 'Hostel settings' },
  Peoples: { 'Driver & Cleaner': 'Drivers & cleaners', 'Parent Book': 'Parent book' },
  Finance: { Finance: 'Finance overview', Fees: 'Collect fees', 'Fees Structure': 'Fee structure', 'Pending Fees': 'Pending fees' },
  'School Plan': { 'School Design': 'Rooms & floor plan', '3D Exam Seating': '3D exam seating' },
}

export const groupLabel = (group: string) => GROUP_LABELS[group] || group
export const pageLabel = (group: string, page: string) => PAGE_LABELS[group]?.[page] || page
