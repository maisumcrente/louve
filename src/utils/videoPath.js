export function toFileUrl(filePath) {
  if (!filePath) return '';

  if (filePath.startsWith('appvideo://')) {
    return filePath;
  }

  if (typeof window !== 'undefined' && window.playbackApi) {
    const normalized = filePath.replaceAll('\\', '/');
    const withLeadingSlash = normalized.startsWith('/') ? normalized : `/${normalized}`;
    // O host fixo é necessário porque o protocolo é registrado como "standard".
    return `appvideo://media${withLeadingSlash.split('/').map(encodeURIComponent).join('/')}`;
  }

  if (typeof window !== 'undefined') {
    const base = `${window.location.protocol}//${window.location.hostname}:3030`;
    return `${base}/media?path=${encodeURIComponent(filePath)}`;
  }

  return '';
}

export function shortName(filePath) {
  if (!filePath) return '—';
  const pieces = filePath.split(/[/\\]/);
  return pieces[pieces.length - 1] || filePath;
}
