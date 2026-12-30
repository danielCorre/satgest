import { useEffect, useState, type ComponentProps } from 'react';
import { ImageOff } from 'lucide-react';
import { apiUrl, authMode, fetchBlob } from '@/lib/api';

/**
 * Dirección mostrable de una imagen protegida. Con cookie de sesión basta la URL de la API;
 * con sesión por token (web en otro dominio) se descarga con la sesión y se usa una URL local.
 */
export function useProtectedUrl(path: string | null) {
  const [state, setState] = useState<{ url: string | null; error: boolean }>({ url: null, error: false });
  useEffect(() => {
    if (!path) return;
    if (authMode === 'cookie') {
      setState({ url: apiUrl(path), error: false });
      return;
    }
    let url: string | null = null;
    let cancelled = false;
    setState({ url: null, error: false });
    fetchBlob(path)
      .then(({ blob }) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setState({ url, error: false });
      })
      .catch(() => !cancelled && setState({ url: null, error: true }));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  return state;
}

/** Imagen servida por la API que requiere sesión (fotos, firmas, códigos QR internos). */
export function ProtectedImage({ path, alt, className, ...rest }: Omit<ComponentProps<'img'>, 'src'> & { path: string }) {
  const { url, error } = useProtectedUrl(path);
  if (error) {
    return (
      <span className={`flex items-center justify-center bg-slate-50 text-slate-300 ${className ?? ''}`} role="img" aria-label={alt}>
        <ImageOff className="size-6" />
      </span>
    );
  }
  if (!url) return <span className={`block animate-pulse bg-slate-100 ${className ?? ''}`} aria-hidden="true" />;
  return <img src={url} alt={alt} className={className} {...rest} />;
}
