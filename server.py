import os
import torch
from fastapi import FastAPI
from pydantic import BaseModel
from transformers import AutoTokenizer, AutoModelForCausalLM
from peft import PeftModel

app = FastAPI(title="SHAI V1 Live Engine")

BASE_MODEL = "google/gemma-3-4b-pt"
LORA_REPO = "Shamaksh/shai-v1-lora"
HF_TOKEN = os.environ.get("HF_TOKEN", "").strip()

print("Loading SHAI V1 tokenizer and base model...")
tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL, token=HF_TOKEN or None)
base_model = AutoModelForCausalLM.from_pretrained(
    BASE_MODEL,
    torch_dtype=torch.bfloat16,
    low_cpu_mem_usage=True,
    token=HF_TOKEN or None,
)

print("Merging trained SHAI V1 LoRA weights...")
model = PeftModel.from_pretrained(base_model, LORA_REPO, token=HF_TOKEN or None).merge_and_unload()
model.eval()
print("SHAI V1 Ready!")

class ChatRequest(BaseModel):
    prompt: str = ""
    message: str = ""
    max_tokens: int = 220

@app.get("/")
def health():
    return {"ok": True, "model": "SHAI_V1", "repo": LORA_REPO}

@app.post("/chat")
def chat(req: ChatRequest):
    user_text = (req.message or req.prompt or "").strip()
    if not user_text:
        return {"ok": False, "error": "Empty prompt"}
    inputs = tokenizer(user_text, return_tensors="pt")
    with torch.no_grad():
        outputs = model.generate(
            **inputs,
            max_new_tokens=min(req.max_tokens, 400),
            do_sample=True,
            temperature=0.7,
            top_p=0.9,
            pad_token_id=tokenizer.eos_token_id,
        )
    reply = tokenizer.decode(outputs[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True).strip()
    return {"ok": True, "model": "SHAI_V1", "reply": reply}
