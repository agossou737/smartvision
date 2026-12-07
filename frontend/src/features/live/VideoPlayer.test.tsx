import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { SessionContext } from "@/features/auth/useSession";
import { VideoPlayer } from "./VideoPlayer";
import { startHls } from "./hls";
import { startWhep, StreamUnavailable } from "./whep";

vi.mock("./whep", async (original) => ({ ...(await original<typeof import("./whep")>()), startWhep: vi.fn() }));
vi.mock("./hls", () => ({ startHls: vi.fn() }));

const token = vi.fn(async () => "tok");
const session = { user: { username: "u", displayName: "U", roles: ["OPERATOR" as const] }, token, logout: () => {} };
const renderPlayer = () => render(<SessionContext value={session}><VideoPlayer cameraId={3} cameraName="Parking" /></SessionContext>);

beforeEach(() => {
  vi.mocked(startWhep).mockReset();
  vi.mocked(startHls).mockReset();
  token.mockClear();
});

test("an unpublished stream says so and retries after 5 seconds with a new token", async () => {
  vi.useFakeTimers();
  vi.mocked(startWhep).mockRejectedValueOnce(new StreamUnavailable("waiting")).mockResolvedValueOnce({ close() {} });
  renderPlayer();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText("Le moteur IA n'a pas encore publié ce flux.")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(4999));
  expect(startWhep).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(startWhep).toHaveBeenCalledTimes(2);
  expect(token).toHaveBeenCalledTimes(2);
  expect(vi.mocked(startWhep).mock.calls[0][0]).toBe("/stream/cam_3_ai/whep");
  vi.useRealTimers();
});

test("a refused stream shows the access message", async () => {
  vi.mocked(startWhep).mockRejectedValueOnce(new StreamUnavailable("forbidden"));
  renderPlayer();
  expect(await screen.findByText("Vous n'avez pas accès au flux de cette caméra.")).toBeInTheDocument();
});

test("a WebRTC failure falls back to HLS and says so", async () => {
  vi.mocked(startWhep).mockRejectedValueOnce(new Error("ice failed"));
  vi.mocked(startHls).mockResolvedValueOnce({ close() {} });
  renderPlayer();
  expect(await screen.findByText(/Lecture en HLS/)).toBeInTheDocument();
  expect(vi.mocked(startHls).mock.calls[0][0]).toBe("/hls/cam_3_ai/index.m3u8");
});

test("a stream that ends after playing says so and reconnects", async () => {
  vi.useFakeTimers();
  let ended: () => void = () => {};
  vi.mocked(startWhep).mockImplementationOnce(async (_url, _token, _video, onEnded) => {
    ended = onEnded!;
    return { close() {} };
  }).mockResolvedValueOnce({ close() {} });
  renderPlayer();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.queryByText("Le moteur IA n'a pas encore publié ce flux.")).not.toBeInTheDocument();
  act(() => ended());
  expect(screen.getByText("Le moteur IA n'a pas encore publié ce flux.")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(startWhep).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});
