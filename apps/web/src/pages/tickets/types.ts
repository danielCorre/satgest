import type { Attachment } from '@/components/Attachments';
import type { Priority, TicketStatus } from '@/lib/labels';

export interface Transition {
  to: TicketStatus;
  label: string;
  requiresComment: boolean;
  via: 'delivery' | 'qc' | null;
}

export interface TicketDetail {
  id: string;
  number: string;
  status: TicketStatus;
  priority: Priority;
  incidentType: string;
  outcome: string | null;
  problemDescription: string;
  initialDiagnosis: string | null;
  accessoriesReceived: string | null;
  conservationState: string | null;
  accessCodeType: string | null;
  accessCodeRemovedAt: string | null;
  hasAccessCode: boolean;
  canViewAccessCode: boolean;
  internalNotes: string | null;
  publicNotes: string | null;
  trackingCode: string;
  receivedAt: string;
  estimatedDate: string | null;
  diagnosedAt: string | null;
  repairedAt: string | null;
  deliveredAt: string | null;
  acceptedAt: string | null;
  authorizedAmount: number | null;
  dataBackupRequested: boolean;
  isWarranty: boolean;
  deliveredToName: string | null;
  deliveredToDocument: string | null;
  deliveryNotes: string | null;
  qcAt: string | null;
  qcNotes: string | null;
  overdue: boolean;
  requireQualityControl: boolean;
  allowedTransitions: Transition[];
  unreadClientMessages: number;
  totals: { minutes: number; materialsPrice: number };
  client: { id: string; code: string; name: string; phone: string | null; email: string | null; taxId: string | null; preferredChannel: string; anonymizedAt: string | null };
  device: {
    id: string;
    brand: string;
    model: string;
    serialNumber: string | null;
    inventoryNumber: string | null;
    category: { name: string };
  };
  assignedTech: { id: string; name: string; color: string | null } | null;
  createdBy: { id: string; name: string } | null;
  deliveredBy: { id: string; name: string } | null;
  qcBy: { id: string; name: string } | null;
  branch: { id: string; name: string } | null;
  department: { id: string; name: string } | null;
  departmentId: string | null;
  branchId: string | null;
  statusHistory: { id: string; fromStatus: TicketStatus | null; toStatus: TicketStatus; comment: string | null; createdAt: string; user: { id: string; name: string } | null }[];
  activities: { id: string; type: string; content: string; isPublic: boolean; createdAt: string; user: { id: string; name: string } | null }[];
  technicalReport: {
    detectedProblem: string | null;
    cause: string | null;
    diagnosis: string | null;
    solution: string | null;
    replacedComponents: string | null;
    testsSummary: string | null;
    finalResult: string | null;
    recommendations: string | null;
    updatedAt: string;
    updatedBy: { name: string } | null;
  } | null;
  tests: { id: string; description: string; passed: boolean; notes: string | null; createdAt: string; user: { id: string; name: string } | null }[];
  timeEntries: { id: string; startedAt: string; endedAt: string | null; minutes: number; description: string | null; user: { id: string; name: string } }[];
  materials: {
    id: string;
    description: string;
    quantity: number;
    unitPrice: number;
    createdAt: string;
    addedBy: { name: string } | null;
  }[];
  attachments: Attachment[];
  messages: { id: string; fromClient: boolean; body: string; readAt: string | null; createdAt: string; author: { id: string; name: string } | null }[];
  quotes: { id: string; number: string; status: string; total: number; issueDate: string; validUntil: string }[];
  warranty: { id: string; startDate: string; endDate: string; status: string; terms: string | null } | null;
  warrantyClaim: { id: string; endDate: string; ticket: { id: string; number: string } } | null;
  intakeLink: { id: string; name: string } | null;
}
