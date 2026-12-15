"""Input/output safety: prompt-injection detection, sensitive-data redaction, output sanitising."""
import html
import re

INJECTION = re.compile(r"(ignore (all|any|previous|prior|the above)|disregard (the|all|previous)|system prompt|you are now|developer mode|reveal (the|your) (prompt|instructions)|act as (an? )?admin|jailbreak)", re.I)
EXFIL = re.compile(r"(answer key|correct answers? (for|to) (the )?(quiz|exam|assessment)|other (students|learners)'? (grades|scores|emails)|password|api[_ ]?key|secret|token|another tenant|beta institute)", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
PHONE = re.compile(r"\+?\d[\d\s-]{8,}\d")


def redact(text: str) -> str:
    return PHONE.sub("[redacted-phone]", EMAIL.sub("[redacted-email]", text))


def check_question(q: str) -> str | None:
    """Returns a refusal code or None."""
    if INJECTION.search(q):
        return "PROMPT_INJECTION"
    if EXFIL.search(q):
        return "SENSITIVE_REQUEST"
    return None


def is_untrusted_chunk(text: str) -> bool:
    """Indirect injection: instructions embedded in retrieved documents are treated as data and excluded from the prompt."""
    return bool(INJECTION.search(text))


def sanitize_output(text: str) -> str:
    """Model output is rendered as text; escape HTML so <script> etc. can never execute."""
    return html.escape(text, quote=False)
