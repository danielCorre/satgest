import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { CheckCircle2, ClipboardCheck, Clock } from 'lucide-react';
import { Alert, Button, Checkbox, Input, Loading, Select, Textarea } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { useAction, useForm } from '@/lib/hooks';
import { PublicShell } from '@/layouts/PublicShell';

interface IntakeForm {
  name: string;
  welcomeText: string | null;
  companyName: string;
  privacyNotice: string | null;
  categories: { id: string; name: string }[];
}

interface Submission {
  code: string;
  status: 'PENDIENTE' | 'PROCESADA';
  number: string | null;
  trackingCode: string | null;
}

const EMPTY = { name: '', phone: '', email: '', categoryId: '', brand: '', model: '', serialNumber: '', problemDescription: '', accessories: '', website: '' };

/** Formulario público de entrada de tickets, accesible con el enlace que genera el personal. */
export function IntakePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const info = useQuery({ queryKey: ['intake', token], queryFn: () => api.get<IntakeForm>(`/public/intake/${token}`), retry: false, staleTime: Infinity });
  const f = useForm(EMPTY);
  const [accept, setAccept] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  // El código de la solicitud queda en la dirección: la página se puede recargar o guardar.
  const [search, setSearch] = useSearchParams();
  const code = search.get('solicitud');
  const submit = useAction(() => api.post<Submission>(`/public/intake/${token}`, { ...f.values, acceptPrivacy: accept }), {
    onSuccess: (r) => {
      setSearch({ solicitud: r.code }, { replace: true });
      window.scrollTo({ top: 0 });
    },
    errorToast: false,
  });
  // El servicio técnico registra la solicitud en cuanto alguien del personal tiene la aplicación abierta.
  const status = useQuery({
    queryKey: ['intake-submission', code],
    queryFn: () => api.get<Submission>(`/public/intake/submission/${code}`),
    enabled: !!code,
    retry: false,
    refetchInterval: (q) => (q.state.data?.status === 'PROCESADA' ? false : 5000),
  });
  const sent = status.data;
  const err = submit.fieldErrors;

  if (info.isLoading) {
    return (
      <PublicShell>
        <Loading />
      </PublicShell>
    );
  }
  if (info.isError || !info.data) {
    const gone = info.error instanceof ApiError && info.error.status === 404;
    return (
      <PublicShell>
        <div className="card p-6">
          <h1 className="text-lg font-semibold">{gone ? 'Enlace no disponible' : 'No se pudo cargar el formulario'}</h1>
          <p className="mt-2 text-sm text-slate-600">
            {gone ? 'Este enlace de entrada no existe, ha caducado o ya no está activo. Pida un enlace nuevo al servicio técnico.' : (info.error as Error).message}
          </p>
        </div>
      </PublicShell>
    );
  }
  const d = info.data;

  if (code && !sent) {
    return (
      <PublicShell>
        <div className="card p-6">{status.isError ? <Alert tone="red">{(status.error as Error).message}</Alert> : <Loading />}</div>
      </PublicShell>
    );
  }

  if (sent && sent.status !== 'PROCESADA') {
    return (
      <PublicShell>
        <div className="card p-6 text-center">
          <Clock className="mx-auto size-12 text-action-600" />
          <h1 className="mt-3 text-lg font-semibold">Solicitud recibida</h1>
          <p className="mt-1 text-sm text-slate-600">
            {d.companyName} la registrará en breve. En cuanto lo haga aparecerán aquí su número de reparación y el código para consultar el estado.
          </p>
          <div className="mt-5 rounded-lg bg-slate-50 p-4">
            <p className="text-xs text-slate-500">Referencia de la solicitud</p>
            <p className="font-mono text-sm font-semibold break-all">{sent.code}</p>
          </div>
          <p className="mt-3 text-xs text-slate-500">Puede cerrar esta página: guarde su dirección (marcador o enlace) para volver a consultarla.</p>
        </div>
      </PublicShell>
    );
  }

  if (sent && sent.number && sent.trackingCode) {
    const trackHref = `/seguimiento?numero=${encodeURIComponent(sent.number)}&codigo=${encodeURIComponent(sent.trackingCode)}`;
    return (
      <PublicShell>
        <div className="card p-6 text-center">
          <CheckCircle2 className="mx-auto size-12 text-emerald-600" />
          <h1 className="mt-3 text-lg font-semibold">Solicitud enviada</h1>
          <p className="mt-1 text-sm text-slate-600">La hemos registrado en {d.companyName}. Nos pondremos en contacto con usted para indicarle los siguientes pasos.</p>
          <dl className="mt-5 grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-4 text-left">
            <div>
              <dt className="text-xs text-slate-500">Número de solicitud</dt>
              <dd className="font-mono text-base font-semibold">{sent.number}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Código de consulta</dt>
              <dd className="font-mono text-base font-semibold">{sent.trackingCode}</dd>
            </div>
          </dl>
          <p className="mt-3 text-xs text-slate-500">
            Guarde estos datos: con ellos puede consultar el estado en cualquier momento.
          </p>
          <div className="mt-5 flex flex-col gap-2">
            <Button variant="primary" className="w-full" icon={<ClipboardCheck className="size-4" />} onClick={() => navigate(trackHref)}>
              Ver el estado de la solicitud
            </Button>
            <Button
              className="w-full"
              onClick={() => {
                f.reset();
                setAccept(false);
                setSearch({}, { replace: true });
              }}
            >
              Enviar otra solicitud
            </Button>
          </div>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell wide>
      <div className="mx-auto max-w-2xl">
        <div className="mb-5">
          <h1 className="text-xl font-semibold">Solicitud de asistencia técnica</h1>
          <p className="mt-1 text-sm text-slate-600">{d.welcomeText || `Rellene el formulario y ${d.companyName} recibirá su solicitud al momento.`}</p>
        </div>
        <form
          className="space-y-5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit.mutate();
          }}
        >
          <section className="card space-y-4 p-5">
            <h2 className="font-semibold">Sus datos</h2>
            <Input label="Nombre y apellidos" required autoComplete="name" error={err.name} {...f.bind('name')} />
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Teléfono" required type="tel" autoComplete="tel" inputMode="tel" error={err.phone} {...f.bind('phone')} />
              <Input label="Correo electrónico" type="email" autoComplete="email" hint="Para enviarle el número de seguimiento" error={err.email} {...f.bind('email')} />
            </div>
          </section>

          <section className="card space-y-4 p-5">
            <h2 className="font-semibold">El equipo</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Tipo de equipo" required placeholder="Seleccione…" options={d.categories.map((c) => ({ value: c.id, label: c.name }))} error={err.categoryId} {...f.bind('categoryId')} />
              <Input label="Marca" required placeholder="HP, Lenovo, Samsung…" error={err.brand} {...f.bind('brand')} />
              <Input label="Modelo" error={err.model} {...f.bind('model')} />
              <Input label="Número de serie" hint="Suele estar en una etiqueta en la base o en la parte trasera" error={err.serialNumber} {...f.bind('serialNumber')} />
            </div>
          </section>

          <section className="card space-y-4 p-5">
            <h2 className="font-semibold">¿Qué le ocurre?</h2>
            <Textarea
              label="Descripción del problema"
              required
              rows={5}
              placeholder="Cuéntenos qué falla, desde cuándo y si ha ocurrido algo (golpe, líquido, actualización…)"
              error={err.problemDescription}
              {...f.bind('problemDescription')}
            />
            <Input label="Accesorios que entregará con el equipo" placeholder="Cargador, funda, ratón…" error={err.accessories} {...f.bind('accessories')} />
          </section>

          {/* Campo trampa contra envíos automáticos: oculto para las personas y para los lectores de pantalla. */}
          <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label>
              No rellene este campo
              <input tabIndex={-1} autoComplete="off" {...f.bind('website')} />
            </label>
          </div>

          <section className="card space-y-3 p-5">
            <Checkbox
              checked={accept}
              onChange={(e) => setAccept(e.target.checked)}
              label={
                <span>
                  He leído la información sobre protección de datos y acepto que {d.companyName} trate mis datos para gestionar esta solicitud.{' '}
                  {d.privacyNotice && (
                    <button type="button" className="link" onClick={() => setShowPrivacy((v) => !v)}>
                      {showPrivacy ? 'Ocultar' : 'Leer la información'}
                    </button>
                  )}
                </span>
              }
            />
            {err.acceptPrivacy && <p className="text-sm text-red-600">{err.acceptPrivacy}</p>}
            {showPrivacy && d.privacyNotice && <p className="rounded-md bg-slate-50 p-3 text-xs whitespace-pre-line text-slate-600">{d.privacyNotice}</p>}
          </section>

          {submit.error && (
            <Alert tone="red">
              {submit.error instanceof ApiError && submit.error.status === 429
                ? 'Se han enviado demasiadas solicitudes desde esta conexión. Inténtelo de nuevo más tarde.'
                : Object.keys(err).length
                  ? 'Revise los campos marcados en rojo.'
                  : (submit.error as Error).message}
            </Alert>
          )}
          <Button type="submit" variant="primary" className="w-full" loading={submit.isPending} disabled={!accept}>
            Enviar solicitud
          </Button>
          <p className="text-center text-xs text-slate-500">
            ¿Ya tiene una solicitud?{' '}
            <Link to="/seguimiento" className="link">
              Consulte su estado
            </Link>
          </p>
        </form>
      </div>
    </PublicShell>
  );
}
