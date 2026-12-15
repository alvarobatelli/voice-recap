// Node 18 prints "ExperimentalWarning: The Fetch API is an experimental feature" the first time
// fetch is used. That is noise for the person, so this one warning (and only this one) is dropped.
const emit = process.emit;

process.emit = function emitWithoutFetchNoise(name, warning, ...rest) {
  if (name === "warning" && warning?.name === "ExperimentalWarning" && /fetch api/i.test(String(warning.message))) return false;
  return emit.call(this, name, warning, ...rest);
};
