function Controller() {
    // Define o diretório padrão por sistema operacional sem exigir root/admin
    if (systemInfo.productType === "windows" || systemInfo.kernelType === "winnt") {
        installer.setValue("TargetDir", installer.value("HomeDir") + "/AppData/Local/CPMExporter");
        installer.setValue("RunProgram", "@TargetDir@/CPMExporterGUI.exe");
    } else {
        installer.setValue("TargetDir", installer.value("HomeDir") + "/Applications/CPMExporter");
        installer.setValue("RunProgram", "@TargetDir@/CPMExporterGUI");
    }
}
