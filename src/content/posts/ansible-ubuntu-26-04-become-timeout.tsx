// Checked on 31 December 2026 against ansible issue 85837, the ansible-core 2.20, 2.21 and 2.22 changelogs, the sudo plugin's code at
// the tags 2.19.15, 2.20.10, 2.20.11, 2.21.5, 2.21.6 and 2.22.0, PyPI, and the sudo-rs README. The old and new prompt checks were run
// on the prompt from the issue: the old one misses it, the new one finds it. No playbook was run on a real Ubuntu 26.04 server.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, DataTable, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "ansible-ubuntu-26-04-become-timeout",
  title: "Your Ansible playbook hangs on Ubuntu 26.04. The new sudo is why",
  seoTitle: "Ansible “waiting for privilege escalation” on Ubuntu 26.04",
  description:
    "Ansible times out waiting for a privilege escalation prompt on Ubuntu 26.04, with the right password. The versions that fix it, and a setting for until then.",
  date: "2027-01-02",
  tags: ["Linux", "CI/CD"],
  readingMinutes: 2,
  service: "infrastructure-as-code",
  cta: "Moving your servers to Ubuntu 26.04 and not sure what else will trip? I can run your playbooks against a test machine first and fix what breaks.",
  summary:
    "Ubuntu 26.04 uses sudo-rs, a new version of sudo that asks for the password in a different way. Older Ansible never spots the question and times out. Upgrade ansible-core to 2.20.11, 2.21.6 or 2.22.0 on the machine that runs Ansible, or set ansible_become_exe to sudo.ws for those hosts.",
};

export const headings: Heading[] = [
  { id: "cause", title: "Two programs that don't understand each other" },
  { id: "upgrade", title: "Upgrade Ansible, not the server" },
  { id: "workaround", title: "Can't upgrade today?" },
  { id: "avoid", title: "The fix I'd skip" },
];

const error = `
Timeout (12s) waiting for privilege escalation prompt
`;

const prompt = `
[sudo via ansible, key=...] password:                      # what Ansible waits for
[sudo: [sudo via ansible, key=...] password:] Password:    # what it gets
`;

const upgrade = `
ansible --version
python3 -m pip install --upgrade "ansible-core>=2.21.6"
`;

const vars = `
ansible_become_exe: sudo.ws
`;

const check = `
sudo --version
update-alternatives --list sudo
`;

export default function Article() {
  return (
    <Prose>
      <p>The playbook is fine on Ubuntu 24.04. You point it at a new 26.04 server, type the same password, and wait:</p>
      <CodeBlock lang="text" code={error} />
      <p>Your password is right. Ansible never typed it.</p>

      <H2 id="cause">Two programs that don&rsquo;t understand each other</H2>
      <p>
        Since version 25.10, Ubuntu uses{" "}
        <A href="https://github.com/trifectatechfoundation/sudo-rs">sudo-rs</A>, a rewrite of sudo in Rust. You still type{" "}
        <code>sudo</code>. But it puts its own text around the password question:
      </p>
      <CodeBlock lang="text" code={prompt} />
      <p>
        Ansible looks for a line that starts with its own words. That line now starts with <code>[sudo:</code>, so Ansible
        keeps waiting until the time runs out.
      </p>
      <p>
        It only happens when Ansible has to give sudo a password, for example with <code>--ask-become-pass</code>. Many
        cloud images let the default user run sudo without one. That&rsquo;s why it can work on AWS and fail on the
        server in your office.
      </p>

      <H2 id="upgrade">Upgrade Ansible, not the server</H2>
      <p>The fix goes on the machine you run Ansible from. It came out on 2 November 2026:</p>
      <DataTable
        caption="First versions that understand sudo-rs"
        head={["You have", "You want"]}
        rows={[
          ["ansible-core 2.22", "any version"],
          ["ansible-core 2.21", "2.21.6"],
          ["ansible-core 2.20", "2.20.11"],
          ["ansible-core 2.19 or older", "move to a newer line"],
          ["the ansible package", "14.6.0, or any 15"],
        ]}
      />
      <CodeBlock lang="bash" code={upgrade} />
      <p>
        If you installed Ansible with pipx or from your distribution, upgrade it the same way you installed it. And check
        your CI image. It often has its own, older copy.
      </p>

      <H2 id="workaround">Can&rsquo;t upgrade today?</H2>
      <p>
        The old sudo is still around on Ubuntu under the name <code>sudo.ws</code>. Tell Ansible to use that one, only
        for the hosts that need it:
      </p>
      <CodeBlock lang="yaml" title="group_vars/ubuntu2604.yml" code={vars} />
      <p>To see what a server has:</p>
      <CodeBlock lang="bash" code={check} />
      <p>Put a note next to that line so somebody takes it out after the upgrade.</p>

      <H2 id="avoid">The fix I&rsquo;d skip</H2>
      <p>
        A popular answer is to give the user <code>NOPASSWD:ALL</code>. It makes the error go away, because sudo stops
        asking. It also means anyone who gets that user&rsquo;s SSH key is root. Fix the version instead.
      </p>
      <p>
        New servers coming up anyway? Two more things to look at: the scripts that call{" "}
        <A href="/blog/openssh-10-7-ssh-keygen-default">ssh-keygen without a type</A>, and{" "}
        <A href="/blog/linux-confusedtcp-cve-2026-157840">this week&rsquo;s kernel bug</A>.
      </p>
    </Prose>
  );
}
