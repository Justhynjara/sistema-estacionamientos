import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const recognize = vi.fn();
const setParameters = vi.fn().mockResolvedValue({});
const terminate = vi.fn();
const createWorker = vi.fn();
vi.mock('tesseract.js', () => ({ createWorker: (...a) => createWorker(...a) }));

import PatenteScanner from './PatenteScanner.jsx';

const stop = vi.fn();
const getUserMedia = vi.fn();
const mediaOriginal = navigator.mediaDevices;

beforeEach(() => {
  vi.clearAllMocks();
  createWorker.mockResolvedValue({ recognize, setParameters, terminate });
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop }] });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: vi.fn()
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'mediaDevices', { value: mediaOriginal, configurable: true });
});

describe('PatenteScanner', () => {
  it('llama onResult una sola vez cuando la misma patente se lee dos veces', async () => {
    recognize.mockResolvedValue({ data: { text: 'BB·CD·12\nCHILE' } });
    const onResult = vi.fn();
    render(<PatenteScanner onResult={onResult} onClose={vi.fn()} intervalo={5} />);
    await waitFor(() => expect(onResult).toHaveBeenCalledWith('BBCD12'));
    await new Promise(r => setTimeout(r, 40));
    expect(onResult).toHaveBeenCalledTimes(1);
  });

  it('usa los recursos propios del sitio y nunca un CDN', async () => {
    recognize.mockResolvedValue({ data: { text: '' } });
    render(<PatenteScanner onResult={vi.fn()} onClose={vi.fn()} intervalo={5} />);
    await waitFor(() => expect(createWorker).toHaveBeenCalled());
    const opciones = createWorker.mock.calls[0][2];
    for (const k of ['workerPath', 'corePath', 'langPath']) expect(opciones[k]).toMatch(/^\/tesseract\//);
    expect(opciones.workerBlobURL).toBe(false);
  });

  it('una lectura que no es patente no rellena nada', async () => {
    recognize.mockResolvedValue({ data: { text: 'ESTACIONAMIENTO' } });
    const onResult = vi.fn();
    render(<PatenteScanner onResult={onResult} onClose={vi.fn()} intervalo={5} />);
    await waitFor(() => expect(recognize.mock.calls.length).toBeGreaterThan(3));
    expect(onResult).not.toHaveBeenCalled();
  });

  it('muestra el mensaje de permiso denegado', async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    render(<PatenteScanner onResult={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No diste permiso para usar la cámara');
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('sin mediaDevices avisa que el navegador no permite la cámara', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    render(<PatenteScanner onResult={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('no permite usar la cámara');
  });

  it('si el lector no carga, lo avisa y sugiere escribir a mano', async () => {
    createWorker.mockRejectedValue(new Error('red'));
    render(<PatenteScanner onResult={vi.fn()} onClose={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('escribe la patente a mano');
  });

  it('al desmontar detiene la cámara y termina el lector', async () => {
    recognize.mockResolvedValue({ data: { text: '' } });
    const { unmount } = render(<PatenteScanner onResult={vi.fn()} onClose={vi.fn()} intervalo={5} />);
    await waitFor(() => expect(recognize).toHaveBeenCalled());
    unmount();
    expect(stop).toHaveBeenCalled();
    expect(terminate).toHaveBeenCalled();
  });

  it('el botón Cerrar llama onClose', async () => {
    const onClose = vi.fn();
    render(<PatenteScanner onResult={vi.fn()} onClose={onClose} />);
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(onClose).toHaveBeenCalled();
  });
});
