// Acme AI Studio Companion — React/Vue-safe login form autofill & form scraper
(() => {
  function setNativeValue(input, value) {
    const proto = Object.getPrototypeOf(input);
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findInputs() {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const pwInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter(visible);
    const pwInput = pwInputs[0] || null;
    let userInput = null;
    const scope = pwInput?.form || document;
    const candidates = Array.from(
      scope.querySelectorAll('input[type="email"], input[type="text"], input[name*="user" i], input[name*="email" i], input[autocomplete="username"]')
    ).filter(visible);
    if (pwInput) {
      userInput = candidates.filter((el) => el.compareDocumentPosition(pwInput) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || candidates[0] || null;
    } else {
      userInput = candidates[0] || null;
    }
    return { userInput, pwInput };
  }

  window.__acmeExtFill = ({ username, password }) => {
    const { userInput, pwInput } = findInputs();
    let filled = 0;
    if (userInput && username) {
      setNativeValue(userInput, username);
      filled += 1;
    }
    if (pwInput && password) {
      setNativeValue(pwInput, password);
      filled += 1;
    }
    return { ok: filled > 0, filled };
  };

  window.__acmeExtScrape = () => {
    const { userInput, pwInput } = findInputs();
    return {
      title: document.title || location.hostname,
      website_url: location.href,
      domain: location.hostname,
      username: userInput?.value || "",
      password: pwInput?.value || "",
    };
  };
})();
