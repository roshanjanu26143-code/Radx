/** The grades of every result, in the management portal and in the parent portal. */
export const GRADES: [number, string][] = [[90, 'A1'], [80, 'A2'], [70, 'B1'], [60, 'B2'], [50, 'C1'], [40, 'C2'], [35, 'D'], [0, 'E']]
export const gradeOf = (percent: number) => GRADES.find(([min]) => percent >= min)?.[1] || 'E'
