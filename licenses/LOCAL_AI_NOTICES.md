# Local AI notices

Citadela Electron's bundled Mac circuit generator runs entirely on this computer.
It includes the Ollama runtime and the Qwen3.5 4B language model, quantized as
Q4_K_M.
No Ollama account, cloud service, paid API, or network connection is used for
inference. The model proposes parts and connections from Citadela's modeled
component library; the app checks a proposal before opening it in the editor.

- Ollama runtime: Copyright Ollama; MIT license. Source:
  https://github.com/ollama/ollama
- Qwen3.5 4B model: Copyright Alibaba Cloud; Apache License 2.0.
  Model: https://ollama.com/library/qwen3.5:4b-q4_K_M
  Upstream model: https://huggingface.co/Qwen/Qwen3.5-4B

The Mac package includes the full Ollama runtime license files in
`local-ai/ollama/`, the model license at
`local-ai/licenses/Qwen3.5-4B-LICENSE.txt`, and this notice.
