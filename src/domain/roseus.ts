/**
 * The roseus colour map, resampled to 256 steps from call-detector's roseus.py (itself copied from
 * vocal-analysis roseus.m), so spectrograms look the same across the lab's tools.
 */
const ROSEUS_HEX =
  "01010101010101010101020201020202030302040402050502050602060802090b020a0d020b0f020c10020d12020e14020f1602111801121a01131c01141e01152001162300172500172700182900182b00192e001a30001b32001c35001c37001d39001e3c001f3e001f4101204302204602214803224a04224d0723510923540b24560c24580e245b10255d1225601425621625651826671a266a1c266c1f266e2126712326732526752726772926792c267b2e257e3025803225823425843725853924863b24883d248a3f238c42238e44228f4622914922924b21934d2194512097532098551f99581f9a5a1e9b5d1d9c5f1d9d611c9d641c9e661b9f681b9f6b1aa06d1aa07019a17219a17418a17718a17917a17b17a17e17a18016a18216a18416a18716a08915a08b15a08d159f8f159f92159e94159e96169d98169c9a169b9c169b9e179aa01799a31898a51897a71996a91a95ab1a94ad1b93af1c92b01d90b21e8fb41f8eb6208db8218bba228abc2389bd2487bf2586c12685c32783c42882c62a80c82b7fc92c7ecb2d7ccc2f7bce3079cf3178d13376d23475d43573d53772d73870d83a6fda3b6edb3d6cdc3e6bdd4069df4168e04366e14465e24663e44762e54961e64b5fe74c5ee84e5de9505bea515aeb5359ec5557ed5656ee5855ef5a54f05c53f05d52f15f50f2614ff3634ef3654df4664cf5684cf56a4bf66c4af66e49f77048f87248f87447f87547f97746f97946fa7c45fa7e45fa8045fa8245fb8445fb8645fb8845fb8a46fb8c46fb8e46fb9047fb9248fb9348fb9549fb974afb994bfb9b4dfa9d4efa9f4ffaa151faa352f9a554f9a756f9a958f8ab5af8ad5cf7af5ef7b161f7b363f6b565f6b768f5b96af4bb6df4bd70f3c175f2c378f2c57bf1c67ef0c881f0ca84efcb88efcd8beecf8eeed191edd395edd498ecd69cecd89fecd9a3ebdba6ebdcaaebdeadebdfb1ebe1b5ebe2b8ebe3bbebe5bfebe6c3ebe8c6ebe9caeceacdecebd1edecd4eeeed8eeefdbf0f1e1f1f2e4f3f3e7f4f4eaf5f5edf7f6eff8f7f2faf8f4fcf9f7fefaf9fefaf9";

/** 256 colours, r g b per entry. */
export const ROSEUS: Uint8Array = (() => {
  const out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256 * 3; i++) out[i] = parseInt(ROSEUS_HEX.substr(i * 2, 2), 16);
  return out;
})();

/** Level in a tile byte: 0 is this many dB, 255 is 0 dB full scale. Matches micdsp::DB_FLOOR. */
export const DB_FLOOR = -160;

export interface DisplaySettings {
  /** Audacity's Gain: added to every level before colouring, in dB. */
  gainDb: number;
  /** Audacity's Range: how many dB below the top the colour map spans. */
  rangeDb: number;
}

/**
 * For each tile byte, its colour as one packed RGBA word (little-endian, as ImageData stores it).
 * Audacity maps level + gain from -range..0 dB onto the colour map.
 */
export function colourTable(settings: DisplaySettings): Uint32Array {
  const table = new Uint32Array(256);
  for (let v = 0; v < 256; v++) {
    const db = DB_FLOOR + (v / 255) * -DB_FLOOR + settings.gainDb;
    const x = Math.min(1, Math.max(0, (db + settings.rangeDb) / settings.rangeDb));
    const i = Math.round(x * 255) * 3;
    table[v] = (255 << 24) | (ROSEUS[i + 2] << 16) | (ROSEUS[i + 1] << 8) | ROSEUS[i];
  }
  return table;
}

/** Colours a tile's bytes into RGBA pixels. */
export function colourise(bytes: Uint8Array, table: Uint32Array, out: Uint32Array): void {
  for (let i = 0; i < bytes.length; i++) out[i] = table[bytes[i]];
}
