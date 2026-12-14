import { ChecklistsEditor } from '@/components/ChecklistsEditor.tsx';

/** Dashboard: view only. Editing is in the Admin Panel (/admin/checklists). */
export default function Checklists() { return <ChecklistsEditor editable={false} />; }
