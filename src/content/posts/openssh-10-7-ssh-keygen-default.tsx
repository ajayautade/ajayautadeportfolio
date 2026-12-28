// Checked on 28 December 2026 against the OpenSSH 10.7 release notes and the EC2 key pair guide. 10.7 itself was not run.
// Run on Ubuntu 24.04 with OpenSSH 9.6: the default file name for both key types, the grep on a sample repo, and a server with the
// two key exchange methods (and finite-field DH) removed. A normal client connected, a client limited to the two got the error shown.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "openssh-10-7-ssh-keygen-default",
  title: "OpenSSH 10.7 changes what ssh-keygen gives you",
  seoTitle: "OpenSSH 10.7: ssh-keygen now makes ECDSA keys by default",
  description:
    "ssh-keygen in OpenSSH 10.7 makes an ECDSA P-384 key unless you ask for something else. Which scripts break, the one-line fix, and what the next release removes.",
  date: "2026-12-28",
  tags: ["Security", "Linux", "AWS"],
  readingMinutes: 2,
  service: "infrastructure-as-code",
  cta: "Do your servers still depend on setup scripts nobody has read in years? I can go through them, move them into code and test them before the next upgrade does.",
  summary:
    "From OpenSSH 10.7, ssh-keygen without a type makes an ECDSA P-384 key instead of Ed25519. Keys you already have keep working. Scripts that expect a file called id_ed25519 don't, so add -t and -f to every ssh-keygen call.",
};

export const headings: Heading[] = [
  { id: "scripts", title: "The file name changes too" },
  { id: "find", title: "Find the calls in your repo" },
  { id: "next-release", title: "The next release is about your servers" },
  { id: "upgrade", title: "Should you upgrade?" },
];

const keygen = `
ssh-keygen -t ed25519 -f ~/.ssh/id_ed25519 -N ""
`;

const find = `
grep -rn 'ssh-keygen' . | grep -vE ' -(t|R|F|l|y)'
`;

const negotiated = `
ssh -v you@server true 2>&1 | grep 'kex: algorithm'
`;

const sshd = `
KexAlgorithms -curve25519-sha256,curve25519-sha256@libssh.org,ecdh-sha2-nistp256
`;

const refused = `
Unable to negotiate with 10.0.0.5 port 22: no matching key exchange method found.
`;

export default function Article() {
  return (
    <Prose>
      <p>
        <A href="https://www.openssh.org/releasenotes.html">OpenSSH 10.7</A> came out on 28 December. Run{" "}
        <code>ssh-keygen</code> without naming a type and you now get an ECDSA P-384 key. Until this release you got
        Ed25519.
      </p>
      <p>The keys you already have are fine. You don&rsquo;t need to replace them.</p>

      <H2 id="scripts">The file name changes too</H2>
      <p>
        The old default wrote <code>~/.ssh/id_ed25519</code>. An ECDSA key goes to <code>~/.ssh/id_ecdsa</code>. So a
        setup script that makes a key and then reads <code>id_ed25519.pub</code> will stop at the second step, because
        that file isn&rsquo;t there.
      </p>
      <p>
        AWS is another place it bites. EC2 takes{" "}
        <A href="https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/create-key-pairs.html">RSA keys, and Ed25519 for Linux</A>
        . You can&rsquo;t import an ECDSA key as a key pair.
      </p>
      <p>Say which type you want and where it should go:</p>
      <CodeBlock lang="bash" code={keygen} />
      <p>
        <code>-N &quot;&quot;</code> means no passphrase, which a script needs. Leave it out when the key is your own.
      </p>

      <H2 id="find">Find the calls in your repo</H2>
      <CodeBlock lang="bash" code={find} />
      <p>
        This lists <code>ssh-keygen</code> lines with no <code>-t</code>, and skips the ones that only read a key or
        clean up <code>known_hosts</code>. Look at Dockerfiles, cloud-init files and CI jobs first. They pick up a new
        OpenSSH the day the base image changes, and nobody is watching.
      </p>

      <H2 id="next-release">The next release is about your servers</H2>
      <p>
        The release after 10.7 will switch off two older key exchange methods in the server:{" "}
        <code>curve25519-sha256</code> and <code>ecdh-sha2-nistp256</code>. A recent client already uses something
        newer. An old backup box, or the SSH library inside a deploy tool, may not. See what a connection uses today:
      </p>
      <CodeBlock lang="bash" code={negotiated} />
      <p>
        If the answer starts with <code>mlkem768</code> or <code>sntrup761</code>, that client is ready. To catch the
        others early, put this in <code>sshd_config</code> on a test server, reload it and let your jobs connect:
      </p>
      <CodeBlock lang="ini" title="/etc/ssh/sshd_config (test server)" code={sshd} />
      <p>I tried it on OpenSSH 9.6. A normal client got in. One that only knew the two old methods got this:</p>
      <CodeBlock lang="text" code={refused} />
      <p>
        The same release drops finite-field Diffie-Hellman from the <code>ssh</code> client. If you still log in to an
        old switch or router, test that from your laptop as well.
      </p>

      <H2 id="upgrade">Should you upgrade?</H2>
      <p>
        Yes, when your distribution ships it. 10.7 also fixes a list of security bugs. Just fix the{" "}
        <code>ssh-keygen</code> lines first, it&rsquo;s five minutes of work.
      </p>
      <p>
        OpenSSH isn&rsquo;t alone in moving off 256-bit curves. Chrome has{" "}
        <A href="/blog/chrome-p-256-ca-certificates-march-2027">a date in March for P-256 certificate authorities</A>.
        And if your scripts live on one person&rsquo;s laptop, start with the{" "}
        <A href="/blog/production-launch-checklist">production checklist</A>.
      </p>
    </Prose>
  );
}
