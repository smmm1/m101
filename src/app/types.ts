export type BusinessStatus = 'pending' | 'in_progress' | 'completed';
export type BusinessType = 'company' | 'partnership' | 'individual';

export interface BusinessRecord {
  id: string;
  sequenceNo: string;
  taxId: string;
  companyName: string;
  type: BusinessType;
  auditorDate: string;
  password: string;
  remark: string;
  eFilingCode: string;
  ssoCode: string;
  status: BusinessStatus;
  isVerifiedDbd: boolean;
  topic?: string;
  sourceType?: 'manual' | 'file_import' | 'excel' | 'pdf' | 'image';
  sourceFileName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionUser {
  id: string;
  username: string;
  displayName?: string;
  role?: string;
  membershipType?: string;
}

export type TaskStatus = 'pending' | 'in_progress' | 'completed';

export interface AnnualTask {
  id: string;
  fiscalYear: string;
  businessId: string;
  businessName: string;
  taskCode: string;
  taskName: string;
  status: TaskStatus;
  dueDate: string;
  note: string;
}

export interface DirectoryData {
  recordsByYear: Record<string, BusinessRecord[]>;
  availableYears: string[];
  directoryRevision: number;
}

export const STATUS_LABEL: Record<BusinessStatus, string> = {
  pending: 'รอดำเนินการ',
  in_progress: 'กำลังดำเนินการ',
  completed: 'เสร็จสิ้น',
};

export const TYPE_LABEL: Record<BusinessType, string> = {
  company: 'บริษัท',
  partnership: 'ห้างหุ้นส่วน',
  individual: 'บุคคลธรรมดา',
};

export const TASK_TYPES: { code: string; name: string }[] = [
  { code: 'PND50', name: 'ภ.ง.ด.50 (ภาษีเงินได้นิติบุคคล)' },
  { code: 'SBC3', name: 'ส.บ.ช.3 (งบการเงินนำส่ง)' },
  { code: 'PND51', name: 'ภ.ง.ด.51 (ภาษีครึ่งปี)' },
  { code: 'DBD', name: 'นำส่งงบการเงิน DBD' },
  { code: 'AGM', name: 'ประชุมใหญ่สามัญประจำปี' },
  { code: 'CUSTOM', name: 'งานอื่น ๆ (กำหนดเอง)' },
];
