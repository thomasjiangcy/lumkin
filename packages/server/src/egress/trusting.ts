export const ownCertificate = "/usr/local/share/ca-certificates/lumkin.crt";
export const allCertificates = "/etc/ssl/certs/ca-certificates.crt";

export const trusting = {
  SSL_CERT_FILE: allCertificates,
  REQUESTS_CA_BUNDLE: allCertificates,
  NODE_EXTRA_CA_CERTS: ownCertificate,
};

export const certificatesFrom = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(
    Object.keys(trusting).flatMap((name) => {
      const value = env[name];

      return value === undefined ? [] : [[name, value]];
    }),
  );
