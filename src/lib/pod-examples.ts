/** Sample kubectl output for the pod troubleshooter, laid out as kubectl prints it. All names are invented. */

const top = (name: string, node: string, status: string, owner: string) => `Name:             ${name}
Namespace:        shop
Priority:         0
Service Account:  default
Node:             ${node}
Start Time:       Fri, 25 Dec 2026 09:12:40 +0530
Labels:           app=${owner}
Annotations:      <none>
Status:           ${status}
IP:               10.0.12.41
IPs:
  IP:           10.0.12.41
Controlled By:  ReplicaSet/${name.replace(/-[a-z0-9]+$/, "")}`;

const conditions = (ready: string) => `Conditions:
  Type                        Status
  PodReadyToStartContainers   True
  Initialized                 True
  Ready                       ${ready}
  ContainersReady             ${ready}
  PodScheduled                True`;

export const POD_EXAMPLES: { label: string; text: string; finds: string }[] = [
  {
    label: "Crash loop",
    finds: "oom",
    text: `${top("api-7c9d5b6f4d-x2k8p", "ip-10-0-12-7.ec2.internal/10.0.12.7", "Running", "api")}
Containers:
  api:
    Container ID:   containerd://5d0c7e1f0b8a
    Image:          registry.example.com/shop/api:1.4.2
    Image ID:       registry.example.com/shop/api@sha256:9f2c4e7a
    Port:           8080/TCP
    Host Port:      0/TCP
    State:          Waiting
      Reason:       CrashLoopBackOff
    Last State:     Terminated
      Reason:       OOMKilled
      Exit Code:    137
      Started:      Fri, 25 Dec 2026 09:31:02 +0530
      Finished:     Fri, 25 Dec 2026 09:33:47 +0530
    Ready:          False
    Restart Count:  6
    Limits:
      memory:  256Mi
    Requests:
      cpu:        100m
      memory:     256Mi
    Environment:  <none>
    Mounts:
      /var/run/secrets/kubernetes.io/serviceaccount from kube-api-access-7xk2d (ro)
${conditions("False")}
QoS Class:                   Burstable
Node-Selectors:              <none>
Tolerations:                 node.kubernetes.io/not-ready:NoExecute op=Exists for 300s
                             node.kubernetes.io/unreachable:NoExecute op=Exists for 300s
Events:
  Type     Reason     Age                  From               Message
  ----     ------     ----                 ----               -------
  Normal   Scheduled  22m                  default-scheduler  Successfully assigned shop/api-7c9d5b6f4d-x2k8p to ip-10-0-12-7.ec2.internal
  Normal   Pulled     2m (x7 over 22m)     kubelet            spec.containers{api}: Container image "registry.example.com/shop/api:1.4.2" already present on machine
  Warning  BackOff    12s (x31 over 18m)   kubelet            spec.containers{api}: Back-off restarting failed container api in pod api-7c9d5b6f4d-x2k8p_shop(3f1c)`,
  },
  {
    label: "Pending",
    finds: "unschedulable",
    text: `Name:             reports-6b8f9c7d5-qq7lm
Namespace:        shop
Priority:         0
Service Account:  default
Node:             <none>
Labels:           app=reports
Annotations:      <none>
Status:           Pending
IP:
IPs:              <none>
Controlled By:    ReplicaSet/reports-6b8f9c7d5
Containers:
  reports:
    Image:      registry.example.com/shop/reports:2.0.1
    Port:       <none>
    Host Port:  <none>
    Limits:
      memory:  8Gi
    Requests:
      cpu:        2
      memory:     8Gi
    Environment:  <none>
    Mounts:       <none>
Conditions:
  Type           Status
  PodScheduled   False
QoS Class:       Burstable
Node-Selectors:  <none>
Tolerations:     node.kubernetes.io/not-ready:NoExecute op=Exists for 300s
Events:
  Type     Reason             Age                 From                Message
  ----     ------             ----                ----                -------
  Warning  FailedScheduling   4m (x3 over 14m)    default-scheduler   0/5 nodes are available: 1 node(s) had untolerated taint(s), 2 Insufficient cpu, 4 Insufficient memory. no new claims to deallocate, preemption: 0/5 nodes are available: 1 Preemption is not helpful for scheduling, 4 No preemption victims found for incoming pod.
  Normal   NotTriggerScaleUp  3m (x12 over 14m)   cluster-autoscaler  pod didn't trigger scale-up: 1 max node group size reached`,
  },
  {
    label: "Image pull",
    finds: "image-not-found",
    text: `${top("web-5f7d8c9b6-m4n2x", "node-2/10.0.12.8", "Pending", "web")}
Containers:
  web:
    Container ID:
    Image:          registry.example.com/shop/web:v2.3.1
    Image ID:
    Port:           3000/TCP
    Host Port:      0/TCP
    State:          Waiting
      Reason:       ImagePullBackOff
    Ready:          False
    Restart Count:  0
    Environment:    <none>
    Mounts:         <none>
${conditions("False")}
QoS Class:                   BestEffort
Events:
  Type     Reason     Age                 From               Message
  ----     ------     ----                ----               -------
  Normal   Scheduled  3m                  default-scheduler  Successfully assigned shop/web-5f7d8c9b6-m4n2x to node-2
  Normal   Pulling    90s (x4 over 3m)    kubelet            spec.containers{web}: Pulling image "registry.example.com/shop/web:v2.3.1"
  Warning  Failed     89s (x4 over 3m)    kubelet            spec.containers{web}: Failed to pull image "registry.example.com/shop/web:v2.3.1": rpc error: code = NotFound desc = failed to pull and unpack image "registry.example.com/shop/web:v2.3.1": failed to resolve reference "registry.example.com/shop/web:v2.3.1": registry.example.com/shop/web:v2.3.1: not found
  Warning  Failed     89s (x4 over 3m)    kubelet            spec.containers{web}: Error: ErrImagePull
  Normal   BackOff    12s (x9 over 3m)    kubelet            spec.containers{web}: Back-off pulling image "registry.example.com/shop/web:v2.3.1"`,
  },
  {
    label: "Failing probe",
    finds: "probe-kill",
    text: `${top("orders-84c6d7f9b-7hv5t", "node-1/10.0.12.9", "Running", "orders")}
Containers:
  orders:
    Container ID:   containerd://88ab01c2d3e4
    Image:          registry.example.com/shop/orders:3.1.0
    Image ID:       registry.example.com/shop/orders@sha256:41d0b7ce
    Port:           8080/TCP
    Host Port:      0/TCP
    State:          Running
      Started:      Fri, 25 Dec 2026 09:40:11 +0530
    Last State:     Terminated
      Reason:       Error
      Exit Code:    143
      Started:      Fri, 25 Dec 2026 09:39:26 +0530
      Finished:     Fri, 25 Dec 2026 09:40:10 +0530
    Ready:          False
    Restart Count:  9
    Limits:
      memory:  1Gi
    Requests:
      cpu:        250m
      memory:     1Gi
    Liveness:     http-get http://:8080/healthz delay=10s timeout=1s period=10s successThreshold=1 failureThreshold=3
    Readiness:    http-get http://:8080/ready delay=0s timeout=1s period=10s successThreshold=1 failureThreshold=3
    Environment:  <none>
    Mounts:       <none>
${conditions("False")}
QoS Class:                   Burstable
Events:
  Type     Reason     Age                 From               Message
  ----     ------     ----                ----               -------
  Normal   Scheduled  12m                 default-scheduler  Successfully assigned shop/orders-84c6d7f9b-7hv5t to node-1
  Normal   Killing    61s (x9 over 11m)   kubelet            spec.containers{orders}: Container orders failed liveness probe, will be restarted
  Warning  Unhealthy  41s (x30 over 12m)  kubelet            spec.containers{orders}: Readiness probe failed: Get "http://10.0.12.41:8080/ready": dial tcp 10.0.12.41:8080: connect: connection refused
  Warning  Unhealthy  21s (x28 over 12m)  kubelet            spec.containers{orders}: Liveness probe failed: Get "http://10.0.12.41:8080/healthz": dial tcp 10.0.12.41:8080: connect: connection refused`,
  },
  {
    label: "Missing Secret",
    finds: "missing-ref",
    text: `${top("mailer-7d4b9c5f8-zk6wd", "node-3/10.0.12.11", "Pending", "mailer")}
Containers:
  mailer:
    Container ID:
    Image:          registry.example.com/shop/mailer:1.0.9
    Image ID:
    Port:           <none>
    Host Port:      <none>
    State:          Waiting
      Reason:       CreateContainerConfigError
    Ready:          False
    Restart Count:  0
    Environment:
      SMTP_PASSWORD:  <set to the key 'password' in secret 'smtp-login'>  Optional: false
    Mounts:           <none>
${conditions("False")}
QoS Class:                   BestEffort
Events:
  Type     Reason     Age                From               Message
  ----     ------     ----               ----               -------
  Normal   Scheduled  2m                 default-scheduler  Successfully assigned shop/mailer-7d4b9c5f8-zk6wd to node-3
  Normal   Pulled     9s (x11 over 2m)   kubelet            spec.containers{mailer}: Container image "registry.example.com/shop/mailer:1.0.9" already present on machine
  Warning  Failed     9s (x11 over 2m)   kubelet            spec.containers{mailer}: Error: secret "smtp-login" not found`,
  },
];
