"""Real sampled memory measurements; no fabricated GPU numbers."""
import os
import threading


class MemorySampler:
    def __init__(self, gpu_requested=False):
        import psutil
        self.process = psutil.Process(os.getpid())
        self.gpu_requested = gpu_requested
        self.rss_peak = 0
        self.vram_peak = None
        self.vram_status = "not_requested" if not gpu_requested else "unavailable"
        self._nvml = None
        self.rss_samples = 0
        self.rss_errors = 0
        self.vram_samples = 0
        self.vram_errors = 0
        self._stop = threading.Event()
        self._thread = None
        if gpu_requested:
            try:
                import pynvml
                pynvml.nvmlInit()
                self._nvml = pynvml
            except Exception:
                pass

    def sample(self):
        try:
            self.rss_peak = max(self.rss_peak, self.process.memory_info().rss)
            self.rss_samples += 1
        except Exception:
            self.rss_errors += 1
        n = self._nvml
        if n is None:
            return
        try:
            used = 0
            found = False
            for i in range(n.nvmlDeviceGetCount()):
                handle = n.nvmlDeviceGetHandleByIndex(i)
                for row in n.nvmlDeviceGetComputeRunningProcesses(handle):
                    if row.pid == self.process.pid:
                        v = row.usedGpuMemory
                        if v is None or v < 0 or v >= 2**63:
                            raise ValueError("unavailable")
                        used += v
                        found = True
            if found:
                self.vram_peak = max(self.vram_peak or 0, used)
                self.vram_samples += 1
                self.vram_status = "sampled_process"
            else:
                self.vram_errors += 1
        except Exception:
            self.vram_errors += 1

    def _poll(self):
        while not self._stop.wait(0.05):
            self.sample()

    def __enter__(self):
        self.sample()
        self._thread = threading.Thread(target=self._poll, daemon=True)
        self._thread.start()
        return self

    def __exit__(self, *_):
        self._stop.set()
        self._thread.join()
        try:
            self.sample()
        finally:
            if self._nvml is not None:
                try:
                    self._nvml.nvmlShutdown()
                except Exception:
                    self.vram_errors += 1

    def result(self):
        return {"peak_rss_bytes_sampled": self.rss_peak,
                "peak_vram_bytes_sampled": self.vram_peak,
                "vram_measurement": self.vram_status,
                "rss_samples": self.rss_samples, "rss_sample_errors": self.rss_errors,
                "vram_samples": self.vram_samples, "vram_sample_errors": self.vram_errors,
                "memory_sample_interval_ms": 50}
