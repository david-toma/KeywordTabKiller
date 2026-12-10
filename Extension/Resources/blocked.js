"use strict";

const api = typeof browser !== "undefined" ? browser : chrome;

function send(msg) {
  try {
    const p = api.runtime.sendMessage(msg);
    return p && typeof p.then === "function" ? p : Promise.resolve();
  } catch (e) {
    return Promise.reject(e);
  }
}

const word = new URLSearchParams(location.search).get("w");
if (word) {
  const reason = document.getElementById("reason");
  reason.textContent = "This page matched the blocked word ";
  const b = document.createElement("b");
  b.textContent = "“" + word + "”";
  reason.append(b, ".");
}

const back = document.getElementById("back");
if (history.length > 1) back.addEventListener("click", () => history.back());
else back.hidden = true;

document.getElementById("close").addEventListener("click", () => {
  send({ type: "closeTab" }).catch(() => window.close());
});

// Pages blocked by Safari's own rules always land here; background.js closes the tab
// instead when "Close the tab" is selected in the app.
send({ type: "blockedPageShown" }).catch(() => {});
