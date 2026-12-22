export type Role =
  | 'SUPER_ADMIN'
  | 'FINANCE'
  | 'EXECUTIVE'
  | 'EMPLOYEE'
  | 'TEAM_LEAD'
  | 'TEAM_MEMBER'
  | 'STORE'
  | 'TECHNICIAN'
  | 'AUDITOR'
  | 'INSURER'
  | 'PROCUREMENT';
export type Action =
  | 'asset.view_all'
  | 'asset.view_private'
  | 'asset.create'
  | 'asset.edit'
  | 'asset.custody'
  | 'asset.retire'
  | 'asset.import'
  | 'asset.label'
  | 'asset.photo'
  | 'asset.finance_edit'
  | 'asset.edit_finance'
  | 'depreciation.manage_methods'
  | 'finance.dashboard_view'
  | 'asset.change_team'
  | 'team.manage_members'
  | 'ticket.work'
  | 'announcement.send'
  | 'report.view'
  | 'system.admin'
  | 'store.operations'
  | 'verification.perform'
  | 'insurer.view'
  | 'procurement.view'
  | 'approvals.act';
export interface TeamMembership {
  teamId: string;
  teamCode: string;
  level: 'LEAD' | 'MEMBER';
}
export interface Capabilities {
  global: Action[];
  teams: Record<string, Action[]>;
}
export type Page<T> = { items: T[]; nextCursor: string | null; totalCount?: number; totalPieces?: number };
export interface AssignablePerson {
  id: string;
  displayName: string;
  email: string;
  employeeCode: string | null;
  designation: string | null;
  department: string | null;
  state: 'ACTIVE' | 'DIRECTORY' | 'INVITED';
  hasPhoto: boolean;
}
export interface User {
  id: string;
  email: string;
  pendingEmail?: string | null;
  displayName: string;
  designation?: string | null;
  departmentId?: string | null;
  department?: string | null;
  managerName?: string | null;
  /** Assets this person currently holds (admin user list only). */
  assetsHeld?: number;
  roles: Role[];
  teams: TeamMembership[];
  capabilities: Capabilities;
  state: 'INVITED' | 'ACTIVE' | 'DISABLED' | 'DIRECTORY';
  hasPhoto?: boolean;
  emailVerifiedAt: string | null;
  portalAcceptedAt: string | null;
  portalNoticeVersion?: string;
  currentNoticeVersion?: string;
  version: number;
  mfaRequired?: boolean;
  mfaEnrolled?: boolean;
  enrollmentOnly?: boolean;
  mfaEnrollmentRequired?: boolean;
  /** Set while a Super Admin previews the portal as another role or team. */
  viewAs?: { target: string; label: string } | null;
}
export interface Assignment {
  id: string;
  assetId?: string;
  userId?: string;
  employeeName?: string;
  employeeDesignation?: string | null;
  employeeDepartment?: string | null;
  employeeEmail?: string | null;
  employeeHasPhoto?: boolean;
  version: number;
  acknowledgement: 'PENDING' | 'ACCEPTED' | 'DISPUTED';
  assignedAt?: string;
  acknowledgedAt?: string;
  note?: string;
}
export interface Asset {
  id: string;
  assetCode: string;
  hasPhoto?: boolean;
  description: string;
  category: string;
  assetType?: string;
  owningTeamId?: string | null;
  status: string;
  version: number;
  identifiers?: AssetIdentifier[];
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  barcode?: string;
  configuration?: string;
  graphics?: string;
  ownershipType?: string;
  departmentId?: string;
  locationId?: string;
  condition?: string;
  riskLevel?: string;
  warrantyExpiry?: string | null;
  amcApplies?: boolean;
  amcExpiry?: string | null;
  purchaseDate?: string;
  capitalisationDate?: string | null;
  purchaseCost?: string | null;
  residualValue?: string | null;
  depreciationMethod?: string;
  usefulLifeYears?: number | null;
  invoiceNumber?: string;
  supplier?: string;
  insurancePolicyNumber?: string;
  insuranceExpiry?: string;
  nextAuditDate?: string;
  lastAuditDate?: string;
  /** Disposal details (sold, scrapped, written off…); the reference needs private-field access. */
  disposalDate?: string | null;
  disposalMethod?: string | null;
  disposalReference?: string | null;
  disposalProceeds?: string | null;
  dataWipeRequired?: string | null;
  commentType?: string | null;
  /** One record for a batch (Admin / Projects): 61 chairs = quantity 61. IT items are 1. */
  quantity?: number;
  quantityUnit?: string | null;
  /** When the asset was last physically checked (a picture taken, or found in a stocktake). */
  lastVerifiedAt?: string | null;
  lastVerifiedHow?: 'PHOTO' | 'CYCLE' | 'MANUAL' | null;
  lastLabelPrintedAt?: string | null;
  remarks?: string;
  financePending?: boolean;
  financeStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  financeRejectionReason?: string | null;
  /** Set when a Super Admin removed the asset from the register (record and history kept). */
  removedAt?: string | null;
  removedReason?: string | null;
  currentAssignment?: Assignment | null;
  kitParts?: { id: string; assetCode: string; description: string; assetType?: string }[];
  kitParent?: { id: string; assetCode: string } | null;
  timeline?: TimelineEvent[];
  [key: string]: unknown;
}
export interface AssetIdentifier {
  id: string;
  kind: 'QR';
  value: string;
  createdAt?: string;
  createdBy?: string | null;
}
export interface TimelineEvent {
  id: string;
  createdAt: string;
  kind?: string;
  type?: string;
  summary?: string;
  body?: string;
  oldStatus?: string | null;
  newStatus?: string | null;
  visibility?: 'PUBLIC' | 'INTERNAL';
  authorName?: string;
}
export interface Ticket {
  id: string;
  ticketNumber: number;
  subject: string;
  description?: string;
  category?: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH';
  status: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED';
  version: number;
  assetId?: string | null;
  reporterId?: string;
  ownerId?: string | null;
  teamId?: string;
  createdAt?: string;
  updatedAt?: string;
  resolution?: string;
  photoCount?: number;
  updates?: TimelineEvent[];
}
export interface ReferenceValue {
  kind: string;
  code: string;
  label: string;
  active: boolean;
  version: number;
}
export interface DepartmentReference {
  id: string;
  name: string;
  code: string;
  active: boolean;
  version: number;
}
export interface LocationReference {
  id: string;
  code: string;
  site?: string | null;
  building?: string | null;
  floor?: string | null;
  room?: string | null;
  name?: string;
  path?: string;
  level?: string;
  parentId?: string | null;
  active: boolean;
  version: number;
}
export interface TeamReference {
  id: string;
  code: string;
  name: string;
  assetCodePrefix: string;
  active: boolean;
  version: number;
  prefixInUse: boolean;
  /** People with an active account in the team, and how many of them are leads. */
  memberCount?: number;
  leadCount?: number;
}
export interface AssetTypePolicy {
  assetTypeCode: string;
  categoryCode?: string;
  requiresCustodian: boolean;
  owningTeamId?: string | null;
  handlingTeamId?: string | null;
}
export interface References {
  values: ReferenceValue[];
  departments: DepartmentReference[];
  locations: LocationReference[];
  teams?: TeamReference[];
  assetTypePolicies?: AssetTypePolicy[];
  categoryPolicies?: { categoryCode: string; handlingTeamId: string; teamIds: string[] }[];
  ticketCategoryTeams?: { categoryCode: string; teamId: string }[];
}
export interface MasterKind {
  kind: string;
  label: string;
  mode: 'EDITABLE' | 'FIXED';
  allowCreate?: boolean;
  allowDeactivate?: boolean;
  description: string;
}
export interface MasterData extends References {
  kinds: MasterKind[];
}
export interface Dashboard {
  role?: string;
  assetCounts?: Record<string, number>;
  openTickets?: number;
  pendingAcknowledgements?: number;
  quarantinedRows?: number;
  unassignedTickets?: number;
  inProgressTickets?: number;
  assignedAssets?: number;
  unknownCounts?: Record<string, number>;
  [key: string]: unknown;
}
export interface ImportBatch {
  id: string;
  version: number;
  state: 'STAGED' | 'REVIEWED' | 'COMMITTED';
  total?: number;
  accepted?: number;
  quarantined?: number;
  issues?: { rowNumber: number; code: string; message: string }[];
  rows?: {
    rowNumber: number;
    state?: string;
    issues?: unknown;
    normalizedFields?: unknown;
    rawFields?: Record<string, unknown>;
  }[];
}
export interface ScanView {
  id: string;
  assetCode: string;
  category: string;
  assetType: string;
  manufacturer: string | null;
  model: string | null;
  department: string | null;
  custodian: {
    userId?: string;
    hasPhoto?: boolean;
    name: string;
    designation: string | null;
    department: string | null;
    acknowledgement: string;
    assignedAt: string;
  } | null;
  location: { site: string; floor: string | null; room: string | null; path: string | null } | null;
  status: string;
  hasPhoto: boolean;
  reportable: boolean;
  canViewFull: boolean;
}
export interface ProposedField {
  value: string;
  confidence: number;
}
export interface InvoiceMeta {
  id: string;
  mime: 'application/pdf' | 'image/jpeg' | 'image/png';
  size: number;
  originalName: string;
  uploadedAt: string;
  extractionState: 'PENDING' | 'DONE' | 'FAILED';
  extractionError: string | null;
  fields: Partial<
    Record<
      'supplier' | 'invoiceNumber' | 'invoiceDate' | 'totalAmount' | 'currency' | 'gstin',
      ProposedField
    >
  >;
  assetIds: string[];
}
export interface FinanceComment {
  id: string;
  assetId: string;
  authorId: string;
  authorName: string;
  body: string;
  entryType: 'COMMENT' | 'EVENT';
  createdAt: string;
}
export interface FinanceQueueItem {
  id: string;
  assetCode: string;
  description: string;
  category: string;
  owningTeamId: string;
  teamCode: string;
  financeStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
  financeRejectionReason: string | null;
  supplier: string | null;
  invoiceNumber: string | null;
  purchaseDate: string | null;
  purchaseCost: string | null;
  invoiceId: string | null;
  invoiceState: 'PENDING' | 'DONE' | 'FAILED' | null;
}
export interface LocationTreeNode {
  id: string;
  code: string;
  level: string;
  name: string;
  parentId: string | null;
  active: boolean;
  version: number;
  depth: number;
  rootId: string;
  assetCount: number;
  purchaseValue: number;
  subtreeAssetCount: number;
  subtreePurchaseValue: number;
  subtreeCurrentValue: number;
}
export interface LocationAsset {
  id: string;
  assetCode: string;
  assetType: string;
  description: string;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  barcode: string | null;
  status: string;
  condition: string;
  purchaseDate: string | null;
  purchaseCost: string | null;
  currency: string | null;
  warrantyExpiry: string | null;
  amcExpiry: string | null;
  version: number;
  owningTeamId: string;
  custodian: { userId: string; name: string; hasPhoto: boolean } | null;
}
export interface LocationAssetsResponse {
  location: LocationTreeNode;
  items: LocationAsset[];
  nextCursor: string | null;
}
export interface RoleFieldPermission {
  roleCode: string;
  fieldName: string;
  canView: boolean;
  canEdit: boolean;
  updatedAt: string;
}
export interface RoleFieldGroup {
  roleCode: string;
  fields: RoleFieldPermission[];
}
/** What someone holding only this role may do (Team Lead / Member: an Employee in one team). */
export interface RoleAccessPreview {
  roles: Role[];
  teams: TeamMembership[];
  capabilities: Capabilities;
}
export interface RoleFieldResponse {
  permissions: RoleFieldGroup[];
  /** Per role, from the API's policy rules; drives the "By role" view. */
  roleAccess?: Record<string, RoleAccessPreview>;
}
export interface CategorySubcategory {
  assetTypeCode: string;
  /** Display name (falls back to the code). */
  label?: string;
  /** Live assets using this subcategory. */
  assetCount?: number;
  categoryCode: string;
  requiresCustodian: boolean;
  owningTeamId: string | null;
  handlingTeamId: string | null;
}
export interface CategoryTeamInfo {
  teamId: string;
  teamCode: string;
  teamName: string;
}
export interface Category {
  categoryCode: string;
  handlingTeamId: string;
  version: number;
  owningTeamIds: string[];
  subcategories: CategorySubcategory[];
}
export interface CategoryResponse {
  categories: Category[];
}
export interface CategoryPatch {
  handlingTeamId: string;
  teamIds: string[];
  reason: string;
}
