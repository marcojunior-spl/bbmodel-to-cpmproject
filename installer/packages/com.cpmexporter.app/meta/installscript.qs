function Component() {
    component.loaded.connect(this, Component.prototype.onLoaded);
}

Component.prototype.onLoaded = function() {
    // Em Windows, oferece opção de criar atalho na Área de Trabalho na página TargetDirectory
    if (installer.isInstaller() && installer.value("os") === "win") {
        installer.addWizardPageItem(component, "DesktopShortcutForm", QInstaller.TargetDirectory);
    }
};

Component.prototype.createOperations = function() {
    component.createOperations();

    var osName = installer.value("os");
    if (osName === "win") {
        // Atalho obrigatório no Menu Iniciar do Windows (removido automaticamente pelo MaintenanceTool)
        component.addOperation(
            "CreateShortcut",
            "@TargetDir@/CPMExporterGUI.exe",
            "@StartMenuDir@/CPM Exporter.lnk",
            "workingDirectory=@TargetDir@",
            "iconPath=@TargetDir@/CPMExporterGUI.exe",
            "description=Exportador nativo .bbmodel para .cpmproject"
        );

        // Atalho opcional na Área de Trabalho (padrão marcado em instalações interativas/silenciosas)
        var form = component.userInterface("DesktopShortcutForm");
        var createDesktop = !form || (form.createDesktopShortcutCheckbox && form.createDesktopShortcutCheckbox.checked);
        if (createDesktop) {
            component.addOperation(
                "CreateShortcut",
                "@TargetDir@/CPMExporterGUI.exe",
                "@DesktopDir@/CPM Exporter.lnk",
                "workingDirectory=@TargetDir@",
                "iconPath=@TargetDir@/CPMExporterGUI.exe",
                "description=Exportador nativo .bbmodel para .cpmproject"
            );
        }
    } else if (systemInfo.kernelType === "linux") {
        var iconDir = "@HomeDir@/.local/share/icons/hicolor/256x256/apps";
        var appsDir = "@HomeDir@/.local/share/applications";
        var iconDest = iconDir + "/cpm-exporter.png";
        var desktopDest = appsDir + "/cpm-exporter.desktop";

        component.addOperation("Mkdir", iconDir);
        component.addOperation("Mkdir", appsDir);
        component.addOperation(
            "Copy",
            "@TargetDir@/cpm-exporter.png",
            iconDest
        );

        var desktopContent =
            "[Desktop Entry]\n" +
            "Type=Application\n" +
            "Version=1.0\n" +
            "Name=CPM Exporter\n" +
            "GenericName=Blockbench to CPM Converter\n" +
            "Comment=Exportador nativo de modelos .bbmodel para .cpmproject\n" +
            "Exec=@TargetDir@/CPMExporterGUI %F\n" +
            "Path=@TargetDir@\n" +
            "Icon=cpm-exporter\n" +
            "Terminal=false\n" +
            "Categories=Graphics;3DGraphics;Utility;\n" +
            "Keywords=blockbench;bbmodel;cpm;cpmproject;minecraft;\n" +
            "StartupNotify=true\n" +
            "StartupWMClass=cpm-exporter-gui\n";

        component.addOperation(
            "CreateDesktopEntry",
            desktopDest,
            desktopContent
        );
    }
};
