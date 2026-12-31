import { calculateSheet } from "./calculate-sheet.ts";

export type Programs = {
  readonly names: ReadonlyArray<string>;
  readonly install: ReadonlyArray<string>;
};

const pandocVersion = "3.15";
const pandocs: Readonly<Record<string, { readonly arch: string; readonly checksum: string }>> = {
  x64: {
    arch: "amd64",
    checksum: "b1b952cf00581713d9141f571b1855bc40fc766061ea97e51bba6f48efa0ddac",
  },
  arm64: {
    arch: "arm64",
    checksum: "715e5137b7594c243c4f5462ebae6d62d9d3f5bfa826f4ae833ade5e40a07052",
  },
};
const pandoc = pandocs[process.arch];

const wheels = [
  {
    name: "python-docx",
    file: "python_docx-1.2.0-py3-none-any.whl",
    folder:
      "https://files.pythonhosted.org/packages/d0/00/1e03a4989fa5795da308cd774f05b704ace555a70f9bf9d3be057b680bcf",
    checksum: "3fd478f3250fbbbfd3b94fe1e985955737c145627498896a8a6bf81f4baf66c7",
  },
  {
    name: "python-pptx",
    file: "python_pptx-1.0.2-py3-none-any.whl",
    folder:
      "https://files.pythonhosted.org/packages/d9/4f/00be2196329ebbff56ce564aa94efb0fbc828d00de250b1980de1a34ab49",
    checksum: "160838e0b8565a8b1f67947675886e9fea18aa5e795db7ae531606d68e785cba",
  },
];

const download = (url: string, file: string, checksum: string) => [
  `curl --silent --show-error --fail --location --retry 3 --output ${file} ${url}`,
  `echo "${checksum}  ${file}" | sha256sum --check --quiet`,
];

export const officePackages = [
  "fonts-crosextra-caladea",
  "fonts-crosextra-carlito",
  "fonts-dejavu-core",
  "fonts-liberation",
  "fonts-noto-cjk",
  "fonts-noto-color-emoji",
  "libreoffice-calc-nogui",
  "libreoffice-impress-nogui",
  "libreoffice-writer-nogui",
  "python3-lxml",
  "python3-openpyxl",
  "python3-pil",
  "python3-typing-extensions",
  "python3-xlsxwriter",
];

export const officePrograms: Programs = {
  names: [
    ...wheels.map(({ name }) => name),
    "calculate-sheet",
    ...(pandoc === undefined ? [] : ["pandoc"]),
  ],
  install: [
    ...wheels.flatMap(({ file, folder, checksum }) => [
      ...download(`${folder}/${file}`, `/tmp/${file}`, checksum),
      `pip install --quiet --no-deps --no-index /tmp/${file}`,
    ]),
    `echo ${Buffer.from(calculateSheet).toString("base64")} | base64 --decode > /usr/local/bin/calculate-sheet`,
    "chmod 755 /usr/local/bin/calculate-sheet",
    ...(pandoc === undefined
      ? []
      : [
          ...download(
            `https://github.com/jgm/pandoc/releases/download/${pandocVersion}/pandoc-${pandocVersion}-linux-${pandoc.arch}.tar.gz`,
            "/tmp/pandoc.tar.gz",
            pandoc.checksum,
          ),
          `tar -xzf /tmp/pandoc.tar.gz -C /usr/local/bin --no-same-owner --strip-components=2 pandoc-${pandocVersion}/bin/pandoc`,
        ]),
  ],
};
