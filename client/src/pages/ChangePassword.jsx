import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Field, Modal, useToast } from '../components/ui';

export default function ChangePassword({ onClose, forced }) {
  const { refresh } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ current: '', password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e?.preventDefault();
    if (f.password !== f.confirm) return toast.error('A confirmação não confere.');
    setBusy(true);
    try {
      await api.post('/auth/change-password', { current: f.current, password: f.password });
      toast.success('Senha alterada.');
      await refresh();
      onClose();
    } catch (err) { toast.error(err); } finally { setBusy(false); }
  };
  return (
    <Modal size="sm" title="Alterar senha" icon={<KeyRound size={18} />} onClose={forced ? undefined : onClose}
      footer={<>{!forced && <button className="btn" onClick={onClose}>Cancelar</button>}<button className="btn primary" disabled={busy} onClick={save}>Salvar</button></>}>
      <form className="col gap-12" onSubmit={save}>
        {forced && <div className="alert amber">Por segurança, defina uma nova senha no primeiro acesso.</div>}
        <Field label="Senha atual"><input className="input" type="password" autoComplete="current-password" value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} /></Field>
        <Field label="Nova senha" hint="Mínimo de 8 caracteres."><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Field label="Confirmar nova senha"><input className="input" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} /></Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
